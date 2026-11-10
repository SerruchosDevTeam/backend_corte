import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletEditSchema } from '../schemas/pallet-edit.schema';
import { palletPermissions } from './pallet-permissions.service';
import { fechasEnvasado, guardarFechaEnvasado } from './pallet-fecha.service';
import { editarNotasCalidad } from './nota-edicion.service';

const include = {
  lote: { include: { tipoCerveza: true } }, tipoEnvase: true,
  posicionActual: { include: { posicion: { include: { bodega: true } } } },
} satisfies Prisma.PalletInclude;
type EditablePallet = Prisma.PalletGetPayload<{ include: typeof include }>;
const date = (value: Date) => value.toISOString().slice(0, 10);
const effective = (p: EditablePallet, envasado: string) => ({
  id: p.idPallet, lote: p.lote.codigoLote,
  idCerveza: p.lote.idCerveza, idEnvase: p.idEnvase,
  cantidad: p.cantidadProductos, fechaEnvasado: envasado,
  fechaIngreso: date(p.fechaIngreso), fechaVencimiento: date(p.fechaVencimiento),
  estado: p.estado, bodega: p.posicionActual?.posicion.bodega.nombre ?? '',
  tipoBodega: p.posicionActual?.posicion.bodega.tipo ?? '',
  posicion: p.posicionActual ? `${p.posicionActual.posicion.fila}${p.posicionActual.posicion.columna} · Nivel ${p.posicionActual.posicion.nivel}` : '',
});
const revision = (p: EditablePallet, fechas: Map<number, string>) => createHash('sha256').update(JSON.stringify({
  ...effective(p, fechas.get(p.idPallet)!), idPosicion: p.posicionActual?.idPosicion, cantidadUbicada: p.posicionActual?.cantidad,
})).digest('hex');
const revisionLote = (pallets: EditablePallet[], fechas: Map<number, string>) => createHash('sha256')
  .update(JSON.stringify(pallets.map(p => [p.idPallet, revision(p, fechas)]).sort((a, b) => Number(a[0]) - Number(b[0]))))
  .digest('hex');
const editable = (p: EditablePallet) => {
  const tipo = p.posicionActual?.posicion.bodega.tipo;
  return tipo === 'PATIO' && p.estado === 'PATIO';
};

async function load(tx: Prisma.TransactionClient, actorId: number, id: number) {
  if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Solo Jefe de planta puede editar pallets en Patio.', 403);
  const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include });
  if (!pallet) throw new ServiceError('El pallet no existe.', 404);
  if (!editable(pallet)) {
    throw new ServiceError('Solo puedes editar pallets disponibles en Patio.', 409);
  }
  return pallet;
}

export async function getPalletEdit(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    const pallet = await load(tx, actorId, id);
    const [cervezas, envases, palletsLote] = await Promise.all([
      tx.tipoCerveza.findMany({ where: { OR: [{ activo: true }, { idCerveza: pallet.lote.idCerveza }] }, orderBy: { nombreCerveza: 'asc' } }),
      tx.tipoEnvase.findMany({ where: { OR: [{ activo: true }, { idEnvase: pallet.idEnvase }] }, orderBy: { nombreEnvase: 'asc' } }),
      tx.pallet.findMany({ where: { idLote: pallet.idLote, estado: { not: 'ELIMINADO' } }, include }),
    ]);
    const fechas = await fechasEnvasado(tx, palletsLote);
    const notas = await tx.notaCalidad.findMany({
      where: { idPallet: { in: palletsLote.map(p => p.idPallet) } },
      orderBy: [{ idPallet: 'asc' }, { fecha: 'asc' }, { idNota: 'asc' }],
      select: { idNota: true, idPallet: true, contenido: true, fecha: true },
    });
    return { pallet: { ...effective(pallet, fechas.get(pallet.idPallet)!), revision: revision(pallet, fechas) }, cervezas, envases,
      notas, lote: { cantidadPallets: palletsLote.length, edicionMasivaDisponible: palletsLote.every(editable), revision: revisionLote(palletsLote, fechas) } };
  });
}

export async function editPallet(actorId: number, id: number, raw: unknown, client = prisma) {
  const parsed = palletEditSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError(parsed.error.issues[0]?.message ?? 'Revisa los datos del pallet.', 400);
  const input = parsed.data;
  return client.$transaction(async tx => {
    const pallet = await load(tx, actorId, id);
    const palletsLote = input.alcance === 'lote'
      ? await tx.pallet.findMany({ where: { idLote: pallet.idLote, estado: { not: 'ELIMINADO' } }, include }) : [pallet];
    if (!palletsLote.some(p => p.idPallet === pallet.idPallet)) throw new ServiceError('El lote cambió. Vuelve a abrir la edición.', 409);
    const fechas = await fechasEnvasado(tx, palletsLote);
    if (revision(pallet, fechas) !== input.revision) throw new ServiceError('El pallet cambió mientras lo editabas. Cierra y vuelve a abrir la edición para revisar los datos actuales.', 409);
    if (input.alcance === 'pallet' && input.idCerveza !== pallet.lote.idCerveza) {
      throw new ServiceError('La cerveza pertenece al lote. Selecciona la edición de todo el lote para cambiarla.', 400);
    }
    if (input.alcance === 'lote' && (!palletsLote.every(editable) || revisionLote(palletsLote, fechas) !== input.revisionLote)) {
      throw new ServiceError('El lote cambió o contiene pallets no disponibles. Cierra y vuelve a abrir la edición.', 409);
    }
    const [cerveza, envase] = await Promise.all([
      tx.tipoCerveza.findUnique({ where: { idCerveza: input.idCerveza } }),
      tx.tipoEnvase.findUnique({ where: { idEnvase: input.idEnvase } }),
    ]);
    if (!cerveza || (!cerveza.activo && input.idCerveza !== pallet.lote.idCerveza)) {
      throw new ServiceError('Selecciona una cerveza activa.', 400);
    }
    if (!envase || (!envase.activo && palletsLote.some(p => input.idEnvase !== p.idEnvase))) {
      throw new ServiceError('Selecciona un envase activo.', 400);
    }
    // La cerveza pertenece al lote: un cambio se refleja en todos sus pallets.
    const cambioCerveza = input.idCerveza !== pallet.lote.idCerveza;
    if (cambioCerveza) {
      await tx.lote.update({ where: { idLote: pallet.idLote }, data: { idCerveza: input.idCerveza } });
    }
    const ids = palletsLote.map(p => p.idPallet);
    await editarNotasCalidad(tx, actorId, ids, input.notas);
    for (const target of palletsLote) {
      const fechaAnterior = fechas.get(target.idPallet)!;
      const cambioFecha = fechaAnterior !== input.fechaEnvasado;
      const fechaVencimiento = cambioCerveza ? new Date(`${input.fechaEnvasado}T00:00:00Z`) : new Date(target.fechaVencimiento);
      if (cambioCerveza) fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cerveza.vidaUtil);
      else if (cambioFecha) fechaVencimiento.setTime(fechaVencimiento.getTime() + Date.parse(input.fechaEnvasado) - Date.parse(fechaAnterior));
      if (cambioFecha) await guardarFechaEnvasado(tx, actorId, target.idPallet, input.fechaEnvasado);
      await tx.pallet.update({ where: { idPallet: target.idPallet }, data: {
        idEnvase: input.idEnvase, cantidadProductos: input.cantidad,
        ...(cambioCerveza || cambioFecha ? { fechaVencimiento } : {}),
      } });
    }
    const positions = await tx.palletPosicion.updateMany({ where: { idPallet: { in: ids } }, data: { cantidad: input.cantidad } });
    if (positions.count !== ids.length) throw new ServiceError('Cambió la ubicación de un pallet; vuelve a abrir la edición.', 409);
    return { guardado: true, ids };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}

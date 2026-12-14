import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletEditSchema } from '../schemas/pallet-edit.schema';
import { palletPermissions } from './pallet-permissions.service';
import { fechasEnvasado, guardarFechaEnvasado } from './pallet-fecha.service';
import { registrarAuditoria } from './auditoria.service';

const include = {
  lote: { include: { tipoCerveza: true } }, tipoEnvase: true,
  posicionActual: { include: { posicion: { include: { bodega: true } } } },
} satisfies Prisma.PalletInclude;
type EditablePallet = Prisma.PalletGetPayload<{ include: typeof include }>;
const CONFLICTO = 'El pallet cambió mientras lo editabas. Cierra y vuelve a abrir la edición para revisar los datos actuales.';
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
  ...effective(p, fechas.get(p.idPallet)!), version: p.version, idPosicion: p.posicionActual?.idPosicion, cantidadUbicada: p.posicionActual?.cantidad,
})).digest('hex');
const revisionLote = (pallets: EditablePallet[], fechas: Map<number, string>) => createHash('sha256')
  .update(JSON.stringify(pallets.map(p => [p.idPallet, revision(p, fechas)]).sort((a, b) => Number(a[0]) - Number(b[0]))))
  .digest('hex');
// Resume el antes y el después para el Registro de actividad. En una edición
// de lote, un campo con valores distintos entre pallets se muestra como «varios».
function cambiosEdicion(pallets: EditablePallet[], fechas: Map<number, string>, cerveza: string, envase: string,
  input: { cantidad: number; fechaEnvasado: string }) {
  const anterior = (values: (string | number)[]) => new Set(values).size === 1 ? String(values[0]) : 'varios';
  const campos = [
    ['Cerveza', anterior(pallets.map(p => p.lote.tipoCerveza.nombreCerveza)), cerveza],
    ['Envase', anterior(pallets.map(p => p.tipoEnvase.nombreEnvase)), envase],
    ['Cantidad', anterior(pallets.map(p => p.cantidadProductos)), String(input.cantidad)],
    ['Fecha de envase', anterior(pallets.map(p => fechas.get(p.idPallet)!)), input.fechaEnvasado],
  ];
  return campos.filter(([, antes, despues]) => antes !== despues).map(([campo, antes, despues]) => ({ campo, antes, despues }));
}

const editable = (p: EditablePallet) => {
  const tipo = p.posicionActual?.posicion.bodega.tipo;
  return !!tipo && ['PATIO', 'CAMARA_FRIO_1', 'CAMARA_FRIO_2'].includes(tipo) &&
    ['PATIO', 'EN_CAMARA', 'RESERVADO'].includes(p.estado);
};

async function load(tx: Prisma.TransactionClient, actorId: number, id: number) {
  if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Tu cargo no tiene permiso para editar pallets.', 403);
  const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include });
  if (!pallet) throw new ServiceError('El pallet no existe.', 404);
  if (!editable(pallet)) {
    throw new ServiceError('Solo puedes editar pallets disponibles en Cámara, Patio o Bodega 2.', 409);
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
      where: { idPallet: { in: palletsLote.map(item => item.idPallet) } },
      select: { idNota: true, idPallet: true, contenido: true, fecha: true },
      orderBy: [{ fecha: 'desc' }, { idNota: 'desc' }],
    });
    return { pallet: { ...effective(pallet, fechas.get(pallet.idPallet)!), revision: revision(pallet, fechas) }, cervezas, envases,
      lote: { cantidadPallets: palletsLote.length, edicionMasivaDisponible: palletsLote.every(editable), revision: revisionLote(palletsLote, fechas) },
      notas: notas.map(nota => ({ ...nota, fecha: nota.fecha.toISOString() })) };
  });
}

async function validatePackage(tx: Prisma.TransactionClient, p: EditablePallet, name: string) {
  const position = p.posicionActual!.posicion;
  if (position.bodega.tipo !== 'CAMARA_FRIO_1') return;
  const row = 'ABCD'.indexOf(position.fila), col = Number(position.columna) - 1;
  const lata = name.toLowerCase().includes('lata');
  const valid = row >= 0 && row < 4 && (col === 3 || (row === 3 && (col === 2 || (col === 1 && lata))) ||
    (row < 3 && (lata ? col >= 0 && col <= 2 : col >= 4 && col <= 5)));
  if (!valid) throw new ServiceError('Ese envase no corresponde a la posición actual. Reorganiza el pallet en una zona compatible antes de cambiarlo.', 400);
  const stack = await tx.palletPosicion.findMany({
    where: { posicion: { idBodega: position.idBodega, fila: position.fila, columna: position.columna }, pallet: { estado: 'EN_CAMARA' } },
    include: { pallet: { include: { tipoEnvase: true } } },
  });
  if ((lata && (position.nivel !== 1 || stack.length > 1)) || stack.some(e => e.idPallet !== p.idPallet && e.pallet.tipoEnvase.nombreEnvase.toLowerCase().includes('lata'))) {
    throw new ServiceError('El cambio de envase no respeta las reglas de apilamiento: las latas deben estar solas en nivel 1.', 400);
  }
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
    if (input.cantidad > envase.cantidadMaxima) {
      throw new ServiceError(`La cantidad debe estar entre 1 y ${envase.cantidadMaxima} para ${envase.nombreEnvase}.`, 400);
    }
    for (const target of palletsLote) await validatePackage(tx, target, envase.nombreEnvase);
    // La cerveza pertenece al lote: un cambio se refleja en todos sus pallets.
    const cambioCerveza = input.idCerveza !== pallet.lote.idCerveza;
    if (cambioCerveza) {
      await tx.lote.update({ where: { idLote: pallet.idLote }, data: { idCerveza: input.idCerveza } });
    }
    const ids = palletsLote.map(p => p.idPallet);
    for (const target of palletsLote) {
      const fechaAnterior = fechas.get(target.idPallet)!;
      const cambioFecha = fechaAnterior !== input.fechaEnvasado;
      const fechaVencimiento = cambioCerveza ? new Date(`${input.fechaEnvasado}T00:00:00Z`) : new Date(target.fechaVencimiento);
      if (cambioCerveza) fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cerveza.vidaUtil);
      else if (cambioFecha) fechaVencimiento.setTime(fechaVencimiento.getTime() + Date.parse(input.fechaEnvasado) - Date.parse(fechaAnterior));
      if (cambioFecha) await guardarFechaEnvasado(tx, actorId, target.idPallet, input.fechaEnvasado);
      // CA-09: el bloqueo vive en la BD; si otra edición subió la versión, no se actualiza ninguna fila.
      const bloqueo = await tx.pallet.updateMany({ where: { idPallet: target.idPallet, version: target.version }, data: {
        idEnvase: input.idEnvase, cantidadProductos: input.cantidad, version: { increment: 1 },
        ...(cambioCerveza || cambioFecha ? { fechaVencimiento } : {}),
      } });
      if (bloqueo.count !== 1) throw new ServiceError(CONFLICTO, 409);
    }
    const positions = await tx.palletPosicion.updateMany({ where: { idPallet: { in: ids } }, data: { cantidad: input.cantidad } });
    if (positions.count !== ids.length) throw new ServiceError('Cambió la ubicación de un pallet; vuelve a abrir la edición.', 409);
    if (input.notas.length) {
      const notasActuales = await tx.notaCalidad.findMany({ where: { idNota: { in: input.notas.map(nota => nota.idNota) } } });
      const idsPallet = new Set(ids);
      for (const cambio of input.notas) {
        const actual = notasActuales.find(nota => nota.idNota === cambio.idNota);
        if (!actual || actual.idPallet !== cambio.idPallet || !idsPallet.has(actual.idPallet) || actual.contenido !== cambio.contenidoOriginal) {
          throw new ServiceError('Una nota cambió mientras editabas. Cierra y vuelve a abrir la edición.', 409);
        }
        const bloqueo = await tx.notaCalidad.updateMany({ where: { idNota: cambio.idNota, version: actual.version },
          data: { contenido: cambio.contenido, version: { increment: 1 } } });
        if (bloqueo.count !== 1) throw new ServiceError('Una nota cambió mientras editabas. Cierra y vuelve a abrir la edición.', 409);
      }
    }
    if (input.nota) await tx.notaCalidad.createMany({ data: ids.map(idPallet => ({ idPallet, idUsuario: actorId, contenido: input.nota, fecha: new Date() })) });
    const cambios = cambiosEdicion(palletsLote, fechas, cerveza.nombreCerveza, envase.nombreEnvase, input);
    if (cambios.length || input.nota || input.notas.length) {
            await registrarAuditoria(tx, {
        idUsuario: actorId,
        idEntidad: pallet.idPallet,
        entidad: 'pallet',
        accion: 'EDITAR',
        detalleExtra: {
          lote: pallet.lote.codigoLote, estilo: cerveza.nombreCerveza, envase: envase.nombreEnvase,
          cantidad: input.cantidad, alcance: input.alcance, pallets: ids.length, cambios,
          notasModificadas: input.notas.length, nota: !!input.nota,
          notas: input.notas.map(n => ({ idNota: n.idNota, idPallet: n.idPallet, antes: n.contenidoOriginal, despues: n.contenido })),
        },
      });
    }
    return { guardado: true, ids };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}

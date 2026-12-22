import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletPermissions } from './pallet-permissions.service';
import { DESTINO_ELIMINACION_PATIO, DESTINO_TRASPASO_PATIO } from '../lib/movimientos';

const PALLET_INCLUDE = {
  lote: { include: { tipoCerveza: true } },
  tipoEnvase: true,
  posicionActual: { include: { posicion: { include: { bodega: true } } } },
} satisfies Prisma.PalletInclude;

type PalletConUbicacion = Prisma.PalletGetPayload<{ include: typeof PALLET_INCLUDE }>;
type PosicionActual = NonNullable<PalletConUbicacion['posicionActual']>;

interface DevolucionContext {
  actorId: number;
  pallet: PalletConUbicacion;
  current: PosicionActual;
  patio: { nombre: string };
  target: { idPosicion: number };
  now: Date;
}

interface CompactarTorreContext {
  actorId: number;
  origin: { idBodega: number; fila: string; columna: string };
  now: Date;
}

interface ReglaUbicacion {
  estado: 'PATIO' | 'EN_CAMARA';
  tipoBodega: 'PATIO' | 'CAMARA_FRIO_1';
  mensaje: string;
}

const ERROR_NO_EN_CAMARA = 'El pallet ya no está disponible en la cámara. Actualiza la pantalla.';
const REGLA_PATIO: ReglaUbicacion = {
  estado: 'PATIO',
  tipoBodega: 'PATIO',
  mensaje: 'Solo se pueden eliminar pallets disponibles en Patio.',
};
const REGLA_CAMARA: ReglaUbicacion = {
  estado: 'EN_CAMARA',
  tipoBodega: 'CAMARA_FRIO_1',
  mensaje: ERROR_NO_EN_CAMARA,
};

async function exigirPermisoEdicion(tx: Prisma.TransactionClient, req: { actorId: number; mensaje: string }) {
  const permisos = await palletPermissions(req.actorId, tx);
  if (!permisos.editar) throw new ServiceError(req.mensaje, 403);
}

async function cargarPalletConUbicacion(tx: Prisma.TransactionClient, req: { id: number }) {
  return tx.pallet.findUnique({ where: { idPallet: req.id }, include: PALLET_INCLUDE });
}

function coincideUbicacion(pallet: PalletConUbicacion, regla: ReglaUbicacion) {
  if (pallet.estado !== regla.estado) return false;
  return pallet.posicionActual?.posicion.bodega.tipo === regla.tipoBodega;
}

function exigirUbicacion(pallet: PalletConUbicacion, regla: ReglaUbicacion): PosicionActual {
  if (!coincideUbicacion(pallet, regla)) throw new ServiceError(regla.mensaje, 409);
  return pallet.posicionActual!;
}

async function obtenerPosicionPatio(tx: Prisma.TransactionClient) {
  const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
  if (!patio) throw new ServiceError('El Patio no está configurado.', 409);
  const target = await tx.posicion.upsert({
    where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
    create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 },
    update: {},
  });
  return { patio, target };
}

async function registrarDevolucion(tx: Prisma.TransactionClient, ctx: DevolucionContext) {
  const { actorId, pallet, current, patio, target, now } = ctx;
  const origin = current.posicion;
  const posicionOrigen = `${origin.fila}${origin.columna} · Nivel ${origin.nivel}`;
  await tx.pallet.update({ where: { idPallet: pallet.idPallet }, data: { estado: 'PATIO', version: { increment: 1 } } });
  await tx.palletPosicion.update({ where: { idPallet: pallet.idPallet }, data: { idPosicion: target.idPosicion, fechaIngreso: now } });
  await tx.movimiento.create({
    data: {
      idUsuario: actorId,
      idPallet: pallet.idPallet,
      idPosicionOrigen: current.idPosicion,
      idPosicionDestino: target.idPosicion,
      fechaMovimiento: now,
      cantidad: current.cantidad,
      destino: DESTINO_TRASPASO_PATIO,
    },
  });
  await tx.auditoria.create({
    data: {
      idUsuario: actorId,
      idEntidad: pallet.idPallet,
      entidad: 'pallet',
      accion: 'DEVOLVER_PATIO',
      fechaHora: now,
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote,
        estilo: pallet.lote.tipoCerveza.nombreCerveza,
        envase: pallet.tipoEnvase.nombreEnvase,
        cantidad: current.cantidad,
        posicionOrigen,
        estadoAnterior: 'EN_CAMARA',
        estadoNuevo: 'PATIO',
        ubicacionDestino: patio.nombre,
      }),
    },
  });
}

async function compactarTorreCamara(tx: Prisma.TransactionClient, ctx: CompactarTorreContext) {
  const { actorId, origin, now } = ctx;
  const celda = { idBodega: origin.idBodega, fila: origin.fila, columna: origin.columna };
  const [remaining, levels] = await Promise.all([
    tx.palletPosicion.findMany({
      where: { posicion: celda, pallet: { estado: 'EN_CAMARA' } },
      include: { posicion: true },
      orderBy: { posicion: { nivel: 'asc' } },
    }),
    tx.posicion.findMany({ where: celda, orderBy: { nivel: 'asc' } }),
  ]);
  for (let i = 0; i < remaining.length; i++) {
    const item = remaining[i];
    const position = levels.find(p => p.nivel === i + 1);
    if (!position) throw new ServiceError('La torre no tiene todos los niveles configurados.', 409);
    if (position.idPosicion === item.idPosicion) continue;
    await tx.palletPosicion.update({ where: { idPallet: item.idPallet }, data: { idPosicion: position.idPosicion } });
    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: item.idPallet,
        idPosicionOrigen: item.idPosicion,
        idPosicionDestino: position.idPosicion,
        fechaMovimiento: now,
        cantidad: item.cantidad,
      },
    });
  }
}

export async function eliminarPalletPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    await exigirPermisoEdicion(tx, { actorId, mensaje: 'Tu cargo no tiene permiso para eliminar pallets.' });
    const pallet = await cargarPalletConUbicacion(tx, { id });
    if (!pallet) throw new ServiceError('El pallet ya no existe.', 404);
    const posicion = exigirUbicacion(pallet, REGLA_PATIO);
    const fechaHora = new Date();
    await tx.auditoria.create({
      data: {
        idUsuario: actorId,
        idEntidad: id,
        entidad: 'pallet',
        accion: 'ELIMINAR',
        fechaHora,
        detalle: JSON.stringify({
          lote: pallet.lote.codigoLote,
          estilo: pallet.lote.tipoCerveza.nombreCerveza,
          envase: pallet.tipoEnvase.nombreEnvase,
          cantidad: pallet.cantidadProductos,
          estadoAnterior: pallet.estado,
          estadoNuevo: 'ELIMINADO',
          ubicacion: posicion.posicion.bodega.nombre,
        }),
      },
    });
    await tx.pallet.update({ where: { idPallet: id }, data: { estado: 'ELIMINADO' } });
    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: id,
        idPosicionOrigen: posicion.idPosicion,
        idPosicionDestino: null,
        fechaMovimiento: fechaHora,
        cantidad: posicion.cantidad,
        destino: DESTINO_ELIMINACION_PATIO,
      },
    });
    // Se libera la posición actual, pero permanecen el pallet, las notas y las alertas.
    await tx.palletPosicion.delete({ where: { idPallet: id } });
    return { eliminado: true, estado: 'ELIMINADO' as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

// HU-18 CA-04b: devuelve un pallet de Cámara a Patio sin eliminarlo, conservando notas,
// liberando su celda, compactando la torre y dejando movimiento + auditoría.
export async function devolverAPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    await exigirPermisoEdicion(tx, { actorId, mensaje: 'Tu cargo no tiene permiso para devolver pallets a Patio.' });
    const pallet = await cargarPalletConUbicacion(tx, { id });
    if (!pallet) throw new ServiceError(ERROR_NO_EN_CAMARA, 409);
    const current = exigirUbicacion(pallet, REGLA_CAMARA);
    const { patio, target } = await obtenerPosicionPatio(tx);
    const now = new Date();
    await registrarDevolucion(tx, { actorId, pallet, current, patio, target, now });
    await compactarTorreCamara(tx, { actorId, origin: current.posicion, now });
    return { guardado: true, estado: 'PATIO' as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

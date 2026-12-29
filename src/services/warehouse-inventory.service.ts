import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import type { PrismaClient, TipoBodega } from '@prisma/client';
import { fechasEnvasado } from './pallet-fecha.service';

export async function getWarehouseInventory(actorId: number, tipo: 'PATIO' | 'CAMARA_FRIO_2') {
  const actor = await prisma.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está disponible.', 403);
  const bodegas = await prisma.bodega.findMany({ where: { tipo }, select: { idBodega: true, nombre: true } });
  const posiciones = await prisma.palletPosicion.findMany({
    where: {
      posicion: { idBodega: { in: bodegas.map(b => b.idBodega) } },
      pallet: { is: { estado: { notIn: ['ELIMINADO', 'DESARMADO'] } } },
    },
    include: { posicion: { include: { bodega: true } }, pallet: { include: { tipoEnvase: true, lote: { include: { tipoCerveza: true } } } } },
    orderBy: { idPallet: 'asc' },
  });
  const fechas = await fechasEnvasado(prisma, posiciones.map(posicion => posicion.pallet));
  return {
    configured: bodegas.length > 0, rows: posiciones.map(({ pallet, posicion, cantidad }) => ({
      id: pallet.idPallet, lote: pallet.lote.codigoLote, cerveza: pallet.lote.tipoCerveza.nombreCerveza,
      envase: pallet.tipoEnvase.nombreEnvase, envaseActivo: pallet.tipoEnvase.activo,
      cantidad, estado: pallet.estado, bodega: posicion.bodega.nombre,
      posicion: `${posicion.fila}${posicion.columna} · Nivel ${posicion.nivel}`,
      fechaIngreso: pallet.fechaIngreso.toISOString(), fechaEnvasado: new Date(`${fechas.get(pallet.idPallet)!}T00:00:00Z`).toISOString(),
      vencimiento: pallet.fechaVencimiento.toISOString(),
      horasMaxFuera: pallet.lote.tipoCerveza.horasMaxFueraACamara,
    }))
  };
}

export async function getWarehousePalletDetail(actorId: number, idPallet: number, tipo: 'PATIO' | 'CAMARA_FRIO_2', db: Pick<PrismaClient, 'usuario' | 'pallet' | 'auditoria'> = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está disponible.', 403);
  const pallet = await db.pallet.findUnique({
    where: { idPallet },
    include: {
      lote: { include: { tipoCerveza: true } }, tipoEnvase: true,
      posicionActual: { include: { posicion: { include: { bodega: true } } } },
      notasCalidad: {
        orderBy: [{ fecha: 'desc' }, { idNota: 'desc' }],
        include: { usuario: { select: { nombre: true, apellidoPaterno: true } } },
      },
    },
  });
  if (!pallet || pallet.estado === 'ELIMINADO' || pallet.estado === 'DESARMADO' || pallet.posicionActual?.posicion.bodega.tipo !== tipo) {
    throw new ServiceError(`El pallet no está disponible en ${tipo === 'PATIO' ? 'Patio' : 'Bodega 2'}.`, 404);
  }
  const { posicionActual } = pallet;
  const fechas = await fechasEnvasado(db, [pallet]);
  return {
    id: pallet.idPallet, lote: pallet.lote.codigoLote,
    cerveza: pallet.lote.tipoCerveza.nombreCerveza,
    envase: pallet.tipoEnvase.nombreEnvase, cantidad: posicionActual.cantidad,
    estado: pallet.estado, bodega: posicionActual.posicion.bodega.nombre,
    posicion: `${posicionActual.posicion.fila}${posicionActual.posicion.columna} · Nivel ${posicionActual.posicion.nivel}`,
    fechaIngreso: pallet.fechaIngreso.toISOString(),
    fechaEnvasado: new Date(`${fechas.get(pallet.idPallet)!}T00:00:00Z`).toISOString(),
    vencimiento: pallet.fechaVencimiento.toISOString(),
    notas: pallet.notasCalidad.map(nota => ({
      id: nota.idNota, contenido: nota.contenido, fecha: nota.fecha.toISOString(),
      autor: `${nota.usuario.nombre} ${nota.usuario.apellidoPaterno}`.trim(),
    })),
  };
}

export async function getPatioPalletDetail(actorId: number, idPallet: number, db: Pick<PrismaClient, 'usuario' | 'pallet' | 'auditoria'> = prisma) {
  return getWarehousePalletDetail(actorId, idPallet, 'PATIO', db);
}

// El inventario reúne existencias con ubicación actual en los tres almacenes.
// Los despachos sin posición permanecen en el historial de movimientos.
export async function getCompleteInventory(actorId: number, client = prisma) {
  const actor = await client.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está disponible.', 403);

  const tipos: TipoBodega[] = ['CAMARA_FRIO_1', 'PATIO', 'CAMARA_FRIO_2'];
  const warehouses = await client.bodega.findMany({
    where: { tipo: { in: tipos } },
    select: { idBodega: true, nombre: true, tipo: true },
    orderBy: { nombre: 'asc' },
  });
  const posiciones = await client.palletPosicion.findMany({
    where: {
      posicion: { idBodega: { in: warehouses.map(b => b.idBodega) } },
      pallet: { is: { estado: { notIn: ['ELIMINADO', 'DESARMADO'] } } },
    },
    include: {
      posicion: { include: { bodega: true } },
      pallet: { include: { tipoEnvase: true, lote: { include: { tipoCerveza: true } } } },
    },
    orderBy: { idPallet: 'asc' },
  });
  const fechas = await fechasEnvasado(client, posiciones.map(p => p.pallet));

  return {
    warehouses,
    rows: posiciones.map(({ pallet, posicion, cantidad }) => ({
      id: pallet.idPallet,
      lote: pallet.lote.codigoLote,
      cerveza: pallet.lote.tipoCerveza.nombreCerveza,
      envase: pallet.tipoEnvase.nombreEnvase,
      envaseActivo: pallet.tipoEnvase.activo,
      cantidad,
      estado: pallet.estado,
      idBodega: posicion.idBodega,
      tipoBodega: posicion.bodega.tipo,
      bodega: posicion.bodega.nombre,
      posicion: `${posicion.fila}${posicion.columna} · Nivel ${posicion.nivel}`,
      // Son columnas DATE: se transmiten como días, sin conversiones de zona horaria.
      fechaEnvasado: fechas.get(pallet.idPallet)!,
      fechaIngreso: pallet.fechaIngreso.toISOString().slice(0, 10),
      vencimiento: pallet.fechaVencimiento.toISOString().slice(0, 10),
    })),
  };
}

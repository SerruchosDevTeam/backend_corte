import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { TipoBodega } from '@prisma/client';

export async function getWarehouseInventory(actorId: number, tipo: 'PATIO' | 'CAMARA_FRIO_2') {
  const actor = await prisma.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está disponible.', 403);
  const bodegas = await prisma.bodega.findMany({ where: { tipo }, select: { idBodega: true, nombre: true } });
  const posiciones = await prisma.palletPosicion.findMany({
    where: { posicion: { idBodega: { in: bodegas.map(b => b.idBodega) } } },
    include: { posicion: { include: { bodega: true } }, pallet: { include: { tipoEnvase: true, lote: { include: { tipoCerveza: true } } } } },
    orderBy: { idPallet: 'asc' },
  });
  return {
    configured: bodegas.length > 0, rows: posiciones.map(({ pallet, posicion, cantidad }) => ({
      id: pallet.idPallet, lote: pallet.lote.codigoLote, cerveza: pallet.lote.tipoCerveza.nombreCerveza,
      envase: pallet.tipoEnvase.nombreEnvase, envaseActivo: pallet.tipoEnvase.activo,
      cantidad, estado: pallet.estado, bodega: posicion.bodega.nombre,
      posicion: `${posicion.fila}${posicion.columna} · Nivel ${posicion.nivel}`,
      fechaIngreso: pallet.fechaIngreso.toISOString(), vencimiento: pallet.fechaVencimiento.toISOString(),
    }))
  };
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
    where: { posicion: { idBodega: { in: warehouses.map(b => b.idBodega) } } },
    include: {
      posicion: { include: { bodega: true } },
      pallet: { include: { tipoEnvase: true, lote: { include: { tipoCerveza: true } } } },
    },
    orderBy: { idPallet: 'asc' },
  });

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
      fechaEnvasado: pallet.lote.fechaProducida.toISOString().slice(0, 10),
      fechaIngreso: pallet.fechaIngreso.toISOString().slice(0, 10),
      vencimiento: pallet.fechaVencimiento.toISOString().slice(0, 10),
    })),
  };
}

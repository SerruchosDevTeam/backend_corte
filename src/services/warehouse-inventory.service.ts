import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';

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
      fechaIngreso: pallet.fechaIngreso.toISOString(), fechaEnvasado: pallet.lote.fechaProducida.toISOString(),
      vencimiento: pallet.fechaVencimiento.toISOString(),
    }))
  };
}

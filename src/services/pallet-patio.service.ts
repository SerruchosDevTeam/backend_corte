import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletPermissions } from './pallet-permissions.service';

export async function eliminarPalletPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Solo Jefe de planta puede eliminar pallets de Patio.', 403);
    const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include: {
      lote: true, posicionActual: { include: { posicion: { include: { bodega: true } } } },
    } });
    if (!pallet) throw new ServiceError('El pallet ya no existe.', 404);
    if (pallet.estado !== 'PATIO' || pallet.posicionActual?.posicion.bodega.tipo !== 'PATIO') {
      throw new ServiceError('Solo se pueden eliminar pallets disponibles en Patio.', 409);
    }
    const fechaHora = new Date();
    const posicion = pallet.posicionActual!;
    await tx.pallet.update({ where: { idPallet: id }, data: { estado: 'ELIMINADO' } });
    await tx.auditoria.create({ data: {
      idUsuario: actorId, idEntidad: id, entidad: 'pallet', accion: 'ELIMINAR_PATIO',
      detalle: JSON.stringify({ lote: pallet.lote.codigoLote, cantidad: pallet.cantidadProductos, idEnvase: pallet.idEnvase, estadoAnterior: 'PATIO', estadoNuevo: 'ELIMINADO', idPosicion: posicion.idPosicion }),
      fechaHora,
    } });
    await tx.movimiento.create({ data: {
      idUsuario: actorId, idPallet: id, idPosicionOrigen: posicion.idPosicion,
      fechaMovimiento: fechaHora, cantidad: posicion.cantidad, destino: 'Eliminado en Patio',
    } });
    return { eliminado: true, estado: 'ELIMINADO' as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

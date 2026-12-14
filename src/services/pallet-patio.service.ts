import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletPermissions } from './pallet-permissions.service';
import { DESTINO_ELIMINACION_PATIO } from '../lib/movimientos';
import { registrarAuditoria } from './auditoria.service';

export async function eliminarPalletPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Tu cargo no tiene permiso para eliminar pallets.', 403);
    const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include: {
      lote: { include: { tipoCerveza: true } }, tipoEnvase: true,
      posicionActual: { include: { posicion: { include: { bodega: true } } } },
    } });
    if (!pallet) throw new ServiceError('El pallet ya no existe.', 404);
    const posicion = pallet.posicionActual;
    if (pallet.estado !== 'PATIO' || !posicion || posicion.posicion.bodega.tipo !== 'PATIO') {
      throw new ServiceError('Solo se pueden eliminar pallets disponibles en Patio.', 409);
    }

    const fechaHora = new Date();
        await registrarAuditoria(tx, {
      idUsuario: actorId,
      idEntidad: id,
      entidad: 'pallet',
      accion: 'ELIMINAR',
      detalleExtra: {
        lote: pallet.lote.codigoLote, estilo: pallet.lote.tipoCerveza.nombreCerveza,
        envase: pallet.tipoEnvase.nombreEnvase, cantidad: pallet.cantidadProductos,
        estadoAnterior: pallet.estado, estadoNuevo: 'ELIMINADO', ubicacion: posicion.posicion.bodega.nombre,
      },
    });
    await tx.pallet.update({ where: { idPallet: id }, data: { estado: 'ELIMINADO' } });
    await tx.movimiento.create({ data: {
      idUsuario: actorId, idPallet: id, idPosicionOrigen: posicion.idPosicion,
      idPosicionDestino: null, fechaMovimiento: fechaHora, cantidad: posicion.cantidad,
      destino: DESTINO_ELIMINACION_PATIO,
    } });
    // Se libera la posición actual, pero permanecen el pallet, las notas y las alertas.
    await tx.palletPosicion.delete({ where: { idPallet: id } });
    return { eliminado: true, estado: 'ELIMINADO' as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

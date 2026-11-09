import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletPermissions } from './pallet-permissions.service';

export async function eliminarPalletPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Tu cargo no tiene permiso para eliminar pallets.', 403);
    const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include: {
      lote: { include: { tipoCerveza: true } }, tipoEnvase: true, posicionActual: { include: { posicion: { include: { bodega: true } } } },
      _count: { select: { movimientos: true } },
      notasCalidad: { select: { idNota: true, idUsuario: true, fecha: true, contenido: true } },
      alertas: { select: { idAlerta: true } },
    } });
    if (!pallet) throw new ServiceError('El pallet ya no existe.', 404);
    if (pallet.estado !== 'PATIO' || pallet.posicionActual?.posicion.bodega.tipo !== 'PATIO') {
      throw new ServiceError('Solo se pueden eliminar pallets disponibles en Patio.', 409);
    }
    if (pallet._count.movimientos) {
      throw new ServiceError('No se puede eliminar este pallet porque tiene movimientos que deben conservarse.', 409);
    }
    const fechaHora = new Date();
    await tx.auditoria.create({ data: {
      idUsuario: actorId, idEntidad: id, entidad: 'pallet', accion: 'ELIMINAR',
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote, estilo: pallet.lote.tipoCerveza.nombreCerveza, envase: pallet.tipoEnvase.nombreEnvase,
        cantidad: pallet.cantidadProductos, idEnvase: pallet.idEnvase, ubicacion: 'Patio',
      }),
      fechaHora,
    } });
    if (pallet.notasCalidad.length) {
      await tx.auditoria.createMany({ data: pallet.notasCalidad.map(nota => ({
        idUsuario: actorId, idEntidad: id, entidad: 'pallet', accion: 'PRESERVAR_NOTA', fechaHora,
        detalle: JSON.stringify({ idNota: nota.idNota, idUsuarioOriginal: nota.idUsuario, fecha: nota.fecha.toISOString(), contenido: nota.contenido }),
      })) });
      await tx.notaCalidad.deleteMany({ where: { idPallet: id } });
    }
    if (pallet.alertas.length) {
      await tx.auditoria.createMany({ data: pallet.alertas.map(alerta => ({
        idUsuario: actorId, idEntidad: id, entidad: 'pallet', accion: 'PRESERVAR_ALERTA', fechaHora,
        detalle: JSON.stringify({ idAlerta: alerta.idAlerta }),
      })) });
      await tx.alerta.updateMany({ where: { idPallet: id }, data: { idPallet: null } });
    }
    await tx.palletPosicion.delete({ where: { idPallet: id } });
    await tx.pallet.delete({ where: { idPallet: id } });
    return { eliminado: true };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

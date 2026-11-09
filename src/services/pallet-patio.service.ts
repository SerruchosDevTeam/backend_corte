import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletPermissions } from './pallet-permissions.service';

export async function eliminarPalletPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Solo Jefe de planta y Calidad pueden eliminar pallets.', 403);
    const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include: {
      lote: true, posicionActual: { include: { posicion: { include: { bodega: true } } } },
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
      detalle: JSON.stringify({ lote: pallet.lote.codigoLote, cantidad: pallet.cantidadProductos, idEnvase: pallet.idEnvase, ubicacion: 'Patio' }),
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

export async function devolverAPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    if (!(await palletPermissions(actorId, tx)).editar) throw new ServiceError('Solo Jefe de planta y Calidad pueden devolver pallets a Patio.', 403);
    const pallet = await tx.pallet.findUnique({ where: { idPallet: id }, include: { posicionActual: { include: { posicion: { include: { bodega: true } } } } } });
    const current = pallet?.posicionActual;
    if (!pallet || !current || pallet.estado !== 'EN_CAMARA' || current.posicion.bodega.tipo !== 'CAMARA_FRIO_1') {
      throw new ServiceError('El pallet ya no está disponible en la cámara. Actualiza la pantalla.', 409);
    }
    const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
    if (!patio) throw new ServiceError('El Patio no está configurado.', 409);
    const target = await tx.posicion.upsert({
      where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
      create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 }, update: {},
    });
    const now = new Date();
    await tx.pallet.update({ where: { idPallet: id }, data: { estado: 'PATIO' } });
    await tx.palletPosicion.update({ where: { idPallet: id }, data: { idPosicion: target.idPosicion, fechaIngreso: now } });
    await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: id, idPosicionOrigen: current.idPosicion, idPosicionDestino: target.idPosicion, fechaMovimiento: now, cantidad: current.cantidad, destino: 'Patio' } });
    const origin = current.posicion;
    const remaining = await tx.palletPosicion.findMany({
      where: { posicion: { idBodega: origin.idBodega, fila: origin.fila, columna: origin.columna }, pallet: { estado: 'EN_CAMARA' } },
      include: { posicion: true }, orderBy: { posicion: { nivel: 'asc' } },
    });
    const levels = await tx.posicion.findMany({ where: { idBodega: origin.idBodega, fila: origin.fila, columna: origin.columna }, orderBy: { nivel: 'asc' } });
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i], position = levels.find(p => p.nivel === i + 1);
      if (!position) throw new ServiceError('La torre no tiene todos los niveles configurados.', 409);
      if (position.idPosicion === item.idPosicion) continue;
      await tx.palletPosicion.update({ where: { idPallet: item.idPallet }, data: { idPosicion: position.idPosicion } });
      await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: item.idPallet, idPosicionOrigen: item.idPosicion, idPosicionDestino: position.idPosicion, fechaMovimiento: now, cantidad: item.cantidad } });
    }
    return { guardado: true };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

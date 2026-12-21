import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletPermissions } from './pallet-permissions.service';
import { DESTINO_ELIMINACION_PATIO, DESTINO_TRASPASO_PATIO } from '../lib/movimientos';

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
    await tx.auditoria.create({ data: {
      idUsuario: actorId, idEntidad: id, entidad: 'pallet', accion: 'ELIMINAR', fechaHora,
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote, estilo: pallet.lote.tipoCerveza.nombreCerveza,
        envase: pallet.tipoEnvase.nombreEnvase, cantidad: pallet.cantidadProductos,
        estadoAnterior: pallet.estado, estadoNuevo: 'ELIMINADO', ubicacion: posicion.posicion.bodega.nombre,
      }),
    } });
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

// HU-18 CA-04b: devuelve un pallet de Cámara a Patio sin eliminarlo, conservando notas,
// liberando su celda, compactando la torre y dejando movimiento + auditoría.
export async function devolverAPatio(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    if (!(await palletPermissions(actorId, tx)).editar) {
      throw new ServiceError('Tu cargo no tiene permiso para devolver pallets a Patio.', 403);
    }
    const pallet = await tx.pallet.findUnique({
      where: { idPallet: id },
      include: {
        lote: { include: { tipoCerveza: true } },
        tipoEnvase: true,
        posicionActual: { include: { posicion: { include: { bodega: true } } } },
      },
    });
    const current = pallet?.posicionActual;
    if (!pallet || !current || pallet.estado !== 'EN_CAMARA' || current.posicion.bodega.tipo !== 'CAMARA_FRIO_1') {
      throw new ServiceError('El pallet ya no está disponible en la cámara. Actualiza la pantalla.', 409);
    }
    const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
    if (!patio) throw new ServiceError('El Patio no está configurado.', 409);

    const target = await tx.posicion.upsert({
      where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
      create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 },
      update: {},
    });

    const now = new Date();
    const origin = current.posicion;
    const posicionOrigen = `${origin.fila}${origin.columna} · Nivel ${origin.nivel}`;

    await tx.pallet.update({
      where: { idPallet: id },
      data: { estado: 'PATIO', version: { increment: 1 } },
    });
    await tx.palletPosicion.update({
      where: { idPallet: id },
      data: { idPosicion: target.idPosicion, fechaIngreso: now },
    });
    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: id,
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
        idEntidad: id,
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

    const remaining = await tx.palletPosicion.findMany({
      where: {
        posicion: { idBodega: origin.idBodega, fila: origin.fila, columna: origin.columna },
        pallet: { estado: 'EN_CAMARA' },
      },
      include: { posicion: true },
      orderBy: { posicion: { nivel: 'asc' } },
    });
    const levels = await tx.posicion.findMany({
      where: { idBodega: origin.idBodega, fila: origin.fila, columna: origin.columna },
      orderBy: { nivel: 'asc' },
    });
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const position = levels.find(p => p.nivel === i + 1);
      if (!position) throw new ServiceError('La torre no tiene todos los niveles configurados.', 409);
      if (position.idPosicion === item.idPosicion) continue;
      await tx.palletPosicion.update({
        where: { idPallet: item.idPallet },
        data: { idPosicion: position.idPosicion },
      });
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

    return { guardado: true, estado: 'PATIO' as const };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

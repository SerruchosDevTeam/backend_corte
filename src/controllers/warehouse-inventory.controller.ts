import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { sendError, sendSuccess } from '../lib/apiResponse';

export async function getWarehouseInventory(req: Request, res: Response) {
  const tipo = req.params.location === 'patio' ? 'PATIO' : req.params.location === 'bodega-2' ? 'CAMARA_FRIO_2' : null;
  if (!tipo) return sendError(res, 'Ubicación inválida.', 400);
  try {
    const actor = await prisma.usuario.findUnique({ where: { idUsuario: req.user!.idUsuario }, select: { estado: true } });
    if (!actor?.estado) return sendError(res, 'La cuenta no está disponible.', 403);
    const bodegas = await prisma.bodega.findMany({ where: { tipo }, select: { idBodega: true, nombre: true } });
    const posiciones = await prisma.palletPosicion.findMany({
      where: { posicion: { idBodega: { in: bodegas.map(b => b.idBodega) } } },
      include: { posicion: { include: { bodega: true } }, pallet: { include: { tipoEnvase: true, lote: { include: { tipoCerveza: true } } } } },
      orderBy: { idPallet: 'asc' },
    });
    return sendSuccess(res, { configured: bodegas.length > 0, rows: posiciones.map(({ pallet, posicion, cantidad }) => ({
      id: pallet.idPallet, lote: pallet.lote.codigoLote, cerveza: pallet.lote.tipoCerveza.nombreCerveza,
      envase: pallet.tipoEnvase.nombreEnvase, envaseActivo: pallet.tipoEnvase.activo,
      cantidad, estado: pallet.estado, bodega: posicion.bodega.nombre,
      posicion: `${posicion.fila}${posicion.columna} · Nivel ${posicion.nivel}`,
      fechaIngreso: pallet.fechaIngreso.toISOString(), vencimiento: pallet.fechaVencimiento.toISOString(),
    })) });
  } catch { return sendError(res, 'No se pudo cargar el inventario de la ubicación.', 500); }
}

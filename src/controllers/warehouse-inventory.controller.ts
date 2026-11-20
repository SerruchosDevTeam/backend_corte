import { Request, Response } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import * as inventoryService from '../services/warehouse-inventory.service';

export async function getCompleteInventory(req: Request, res: Response) {
  try { return sendSuccess(res, await inventoryService.getCompleteInventory(req.user!.idUsuario)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudo cargar el inventario. Intenta actualizar nuevamente.', 500);
  }
}

export async function getWarehouseInventory(req: Request, res: Response) {
  const tipo = req.params.location === 'patio' ? 'PATIO' : req.params.location === 'bodega-2' ? 'CAMARA_FRIO_2' : null;
  if (!tipo) return sendError(res, 'Ubicación inválida.', 400);
  try { return sendSuccess(res, await inventoryService.getWarehouseInventory(req.user!.idUsuario, tipo)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudo cargar el inventario de la ubicación.', 500);
  }
}

export async function getWarehousePalletDetail(req: Request, res: Response) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'ID de pallet inválido.', 400);
  const tipo = req.params.location === 'patio' ? 'PATIO' : req.params.location === 'bodega-2' ? 'CAMARA_FRIO_2' : null;
  if (!tipo) return sendError(res, 'Ubicación inválida.', 400);
  try { return sendSuccess(res, await inventoryService.getWarehousePalletDetail(req.user!.idUsuario, id, tipo)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudieron cargar los detalles del pallet.', 500);
  }
}

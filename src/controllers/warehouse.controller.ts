import { Request, Response } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import * as warehouseService from '../services/warehouse.service';

async function respondWithGrid(rawId: string, res: Response): Promise<void> {
  try { sendSuccess(res, await warehouseService.getWarehouseGrid(rawId)); }
  catch (error) {
    if (error instanceof ServiceError) {
      sendError(res, error.message, error.status);
      return;
    }
    console.error('Error fetching warehouse grid:', error);
    sendError(res, 'Error al obtener la grilla de la bodega', 500);
  }
}

export async function getWarehouseGrid(req: Request, res: Response): Promise<void> {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  await respondWithGrid(rawId, res);
}

export async function getMainWarehouseGrid(_req: Request, res: Response): Promise<void> {
  await respondWithGrid('main', res);
}

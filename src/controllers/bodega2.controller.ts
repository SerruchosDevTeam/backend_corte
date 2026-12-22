import type { Request, Response } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import * as bodega2Service from '../services/bodega2.service';

export async function getBodega2Stock(req: Request, res: Response) {
  try {
    return sendSuccess(res, await bodega2Service.getBodega2Stock(req.user!.idUsuario));
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudo cargar el inventario de Bodega 2.', 500);
  }
}

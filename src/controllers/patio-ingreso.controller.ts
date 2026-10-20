import type { Request, Response } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import { createPatioIngreso as createIngreso } from '../services/patio-ingreso.service';

export async function createPatioIngreso(req: Request, res: Response) {
  try { return sendSuccess(res, await createIngreso(req.user!.idUsuario, req.body), 201); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    console.error('Error al registrar ingreso en Patio:', error);
    return sendError(res, 'No se pudo registrar el ingreso en Patio.', 500);
  }
}

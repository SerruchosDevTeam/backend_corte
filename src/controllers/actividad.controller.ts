import { RequestHandler } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { listActividad } from '../services/actividad.service';

export const getActividad: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await listActividad()); }
  catch (error) {
    console.error('Error al obtener actividad:', error);
    return sendError(res, 'No se pudo obtener el registro de actividad', 500);
  }
};

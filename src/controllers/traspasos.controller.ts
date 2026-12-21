import type { RequestHandler } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { prismaErrorCode, ServiceError } from '../lib/service-error';
import {
  traspasarCamaraAPatio,
  traspasarDesdeBodega2,
  traspasarHaciaBodega2,
  traspasarPatioACamara,
} from '../services/traspasos.service';

function handleTraspasoError(res: Parameters<RequestHandler>[1], error: unknown, fallback: string) {
  if (error instanceof ServiceError) return sendError(res, error.message, error.status);
  if (['P2034', 'P2025', 'P2002'].includes(prismaErrorCode(error) ?? '')) {
    return sendError(res, 'El inventario cambió mientras se procesaba el traspaso. Actualiza la pantalla y vuelve a intentarlo.', 409);
  }
  return sendError(res, fallback, 500);
}

export const postPatioACamara: RequestHandler = async (req, res) => {
  try {
    return sendSuccess(res, await traspasarPatioACamara(req.user!.idUsuario, req.body));
  } catch (error) {
    return handleTraspasoError(res, error, 'No se pudo completar el traspaso de Patio a Cámara.');
  }
};

export const postCamaraAPatio: RequestHandler = async (req, res) => {
  try {
    return sendSuccess(res, await traspasarCamaraAPatio(req.user!.idUsuario, req.body));
  } catch (error) {
    return handleTraspasoError(res, error, 'No se pudo completar el traspaso de Cámara a Patio.');
  }
};

export const postHaciaBodega2: RequestHandler = async (req, res) => {
  try {
    return sendSuccess(res, await traspasarHaciaBodega2(req.user!.idUsuario, req.body));
  } catch (error) {
    return handleTraspasoError(res, error, 'No se pudo completar el traspaso hacia Bodega 2.');
  }
};

export const postDesdeBodega2: RequestHandler = async (req, res) => {
  try {
    return sendSuccess(res, await traspasarDesdeBodega2(req.user!.idUsuario, req.body));
  } catch (error) {
    return handleTraspasoError(res, error, 'No se pudo completar el traspaso desde Bodega 2.');
  }
};

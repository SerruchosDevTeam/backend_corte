import { RequestHandler } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { crearPalletSchema, ubicarPalletSchema } from '../schemas/pallet.schema';
import * as palletService from '../services/pallet.service';

export const getListaIngresos: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await palletService.listIngresos()); }
  catch (error) {
    console.error('Error al obtener lista de ingresos:', error);
    return sendError(res, 'Error interno del servidor', 500);
  }
};

export const crearPallet: RequestHandler = async (req, res) => {
  const parsed = crearPalletSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(res, parsed.error.issues.map(issue => issue.message).join(' '), 400);
  try {
    return sendSuccess(res, await palletService.createPallet(parsed.data, req.user!.idUsuario), 201);
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    // Dos ingresos simultáneos en la misma torre o con el mismo lote nuevo.
    if (['P2034', 'P2002'].includes(prismaErrorCode(error) ?? '')) {
      return sendError(res, 'Otro usuario registró un ingreso al mismo tiempo. Revise la ubicación y vuelva a confirmar.', 409);
    }
    console.error('Error al registrar el ingreso:', error);
    return sendError(res, 'No se pudo registrar el ingreso.', 500);
  }
};

export const ubicarPallet: RequestHandler = async (req, res) => {
  const idPallet = Number(req.params.id);
  if (!Number.isSafeInteger(idPallet) || idPallet < 1) return sendError(res, 'Identificador de pallet inválido.', 400);
  const parsed = ubicarPalletSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendError(res, parsed.error.issues.map(issue => issue.message).join(' '), 400);
  try {
    return sendSuccess(res, await palletService.ubicarPallet(idPallet, parsed.data, req.user!.idUsuario));
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    // Dos usuarios ubicando a la vez en la misma torre.
    if (['P2034', 'P2002'].includes(prismaErrorCode(error) ?? '')) {
      return sendError(res, 'Otro usuario movió pallets en esa torre al mismo tiempo. Revise la ubicación y vuelva a confirmar.', 409);
    }
    console.error('Error al ubicar el pallet:', error);
    return sendError(res, 'No se pudo ubicar el pallet.', 500);
  }
};

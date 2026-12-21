import type { RequestHandler } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { prismaErrorCode, ServiceError } from '../lib/service-error';
import { palletIdSchema } from '../schemas/pallet-operations.schema';
import { devolverAPatio, eliminarPalletPatio } from '../services/pallet-patio.service';

export const eliminarPalletDePatio: RequestHandler = async (req, res) => {
  const id = palletIdSchema.safeParse(Number(req.params.id));
  if (!id.success) return sendError(res, 'Pallet inválido.', 400);
  try { return sendSuccess(res, await eliminarPalletPatio(req.user!.idUsuario, id.data)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    if (['P2034', 'P2025', 'P2003'].includes(prismaErrorCode(error) ?? '')) return sendError(res, 'El pallet cambió o tiene historial asociado. Actualiza los datos y vuelve a intentarlo.', 409);
    return sendError(res, 'No se pudo eliminar el pallet.', 500);
  }
};

export const devolverPalletAPatio: RequestHandler = async (req, res) => {
  const id = palletIdSchema.safeParse(Number(req.params.id));
  if (!id.success) return sendError(res, 'Pallet inválido.', 400);
  try { return sendSuccess(res, await devolverAPatio(req.user!.idUsuario, id.data)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    if (['P2034', 'P2025'].includes(prismaErrorCode(error) ?? '')) return sendError(res, 'La cámara cambió mientras devolvías el pallet. Actualiza la pantalla y vuelve a intentarlo.', 409);
    return sendError(res, 'No se pudo devolver el pallet a Patio.', 500);
  }
};

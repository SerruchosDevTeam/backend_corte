import type { RequestHandler, Response } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { prismaErrorCode, ServiceError } from '../lib/service-error';
import { palletIdSchema } from '../schemas/pallet-operations.schema';
import { editPallet, getPalletEdit } from '../services/pallet-edit.service';
import { palletPermissions } from '../services/pallet-permissions.service';

function failure(res: Response, error: unknown) {
  if (error instanceof ServiceError) return sendError(res, error.message, error.status);
  if (['P2034', 'P2025'].includes(prismaErrorCode(error) ?? '')) return sendError(res, 'Los datos cambiaron durante el guardado. Actualiza y vuelve a intentarlo.', 409);
  console.error('Error de edición de pallet:', error);
  return sendError(res, 'No se pudieron guardar o cargar los datos del pallet.', 500);
}
export const permisosPallet: RequestHandler = async (req, res) => {
  try { return sendSuccess(res, await palletPermissions(req.user!.idUsuario)); }
  catch (error) { return failure(res, error); }
};
export const obtenerEdicion: RequestHandler = async (req, res) => {
  const id = palletIdSchema.safeParse(Number(req.params.id));
  if (!id.success) return sendError(res, 'Pallet inválido.', 400);
  try { return sendSuccess(res, await getPalletEdit(req.user!.idUsuario, id.data)); }
  catch (error) { return failure(res, error); }
};
export const guardarEdicion: RequestHandler = async (req, res) => {
  const id = palletIdSchema.safeParse(Number(req.params.id));
  if (!id.success) return sendError(res, 'Pallet inválido.', 400);
  try { return sendSuccess(res, await editPallet(req.user!.idUsuario, id.data, req.body)); }
  catch (error) { return failure(res, error); }
};

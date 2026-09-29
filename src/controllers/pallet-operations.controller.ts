import { RequestHandler, Response } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { prismaErrorCode } from '../lib/service-error';
import { palletOperation, PalletOperationError } from '../services/pallet-operations.service';
import { palletIdSchema, reorganizarSchema, updatePalletSchema, dispatchManySchema, dispatchSchema } from '../schemas/pallet-operations.schema';
function failure(res: Response, error: unknown) {
  if (error instanceof PalletOperationError) return sendError(res, error.message, error.status);
  if (['P2034', 'P2025'].includes(prismaErrorCode(error) ?? '')) return sendError(res, 'La cámara cambió durante la operación. Actualiza los datos y vuelve a intentarlo.', 409);
  return sendError(res, 'No se pudieron guardar los cambios. Inténtalo nuevamente.', 500);
}
export const reorganizarPallets: RequestHandler = async (req, res) => {
  const data = reorganizarSchema.safeParse(req.body);
  if (!data.success) return sendError(res, 'Movimientos o posiciones inválidos.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'move', moves: data.data.movimientos, expected: data.data.esperado })); }
  catch (error) { return failure(res, error); }
};
export const despacharVariosPallets: RequestHandler = async (req, res) => {
  const data = dispatchManySchema.safeParse(req.body);
  if (!data.success) return sendError(res, 'Selecciona pallets distintos e indica un destino de hasta 150 caracteres.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'dispatch-many', ...data.data })); }
  catch (error) { return failure(res, error); }
};
export const despacharPallet: RequestHandler = async (req, res) => {
  const parsedId = palletIdSchema.safeParse(Number(req.params.id));
  const data = dispatchSchema.safeParse(req.body);
  if (!parsedId.success || !data.success) return sendError(res, 'Indica un pallet válido y un destino de hasta 150 caracteres.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'dispatch', id: parsedId.data, destino: data.data.destino })); }
  catch (error) { return failure(res, error); }
};
export const actualizarPallet: RequestHandler = async (req, res) => {
  const parsedId = palletIdSchema.safeParse(Number(req.params.id));
  const data = updatePalletSchema.safeParse(req.body);
  if (!parsedId.success || !data.success) return sendError(res, 'Posición o nota inválida.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'move', moves: [{ id: parsedId.data, posicion: data.data.posicion }], nota: data.data.nota })); }
  catch (error) { return failure(res, error); }
};

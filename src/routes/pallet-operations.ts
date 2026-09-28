import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requireAuth } from '../middlewares/auth.middleware';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { palletOperation, PalletOperationError } from '../lib/pallet-operations';

const router = Router();
router.use(requireAuth);
const id = z.number().int().positive().max(2147483647);
const posicion = z.object({ row: z.number().int().min(0).max(3), col: z.number().int().min(0).max(5), nivel: z.number().int().min(1).max(4).default(1) }).strict();
const move = z.object({ id, posicion }).strict();
const batch = z.object({ movimientos: z.array(move).min(1).max(500), esperado: z.array(move).max(200).refine(rows => new Set(rows.map(r => r.id)).size === rows.length) }).strict();
const update = z.object({ posicion, nota: z.string().trim().max(2000).optional() }).strict();
function failure(res: Response, error: unknown) {
  if (error instanceof PalletOperationError) return sendError(res, error.message, error.status);
  if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2025'].includes(error.code)) return sendError(res, 'La cámara cambió durante la operación. Actualiza los datos y vuelve a intentarlo.', 409);
  return sendError(res, 'No se pudieron guardar los cambios. Inténtalo nuevamente.', 500);
}
router.post('/reorganizar', async (req, res) => {
  const data = batch.safeParse(req.body);
  if (!data.success) return sendError(res, 'Movimientos o posiciones inválidos.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'move', moves: data.data.movimientos, expected: data.data.esperado })); }
  catch (error) { return failure(res, error); }
});
router.post('/despachar-varios', async (req, res) => {
  const data = z.object({ ids: z.array(id).min(1).max(200).refine(ids => new Set(ids).size === ids.length), destino: z.string().trim().min(1).max(150) }).strict().safeParse(req.body);
  if (!data.success) return sendError(res, 'Selecciona pallets distintos e indica un destino de hasta 150 caracteres.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'dispatch-many', ...data.data })); }
  catch (error) { return failure(res, error); }
});
router.post('/:id/despacho', async (req, res) => {
  const parsedId = id.safeParse(Number(req.params.id));
  const data = z.object({ destino: z.string().trim().min(1).max(150) }).strict().safeParse(req.body);
  if (!parsedId.success || !data.success) return sendError(res, 'Indica un pallet válido y un destino de hasta 150 caracteres.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'dispatch', id: parsedId.data, destino: data.data.destino })); }
  catch (error) { return failure(res, error); }
});
router.patch('/:id', async (req, res) => {
  const parsedId = id.safeParse(Number(req.params.id));
  const data = update.safeParse(req.body);
  if (!parsedId.success || !data.success) return sendError(res, 'Posición o nota inválida.', 400);
  try { return sendSuccess(res, await palletOperation(req.user!.idUsuario, { kind: 'move', moves: [{ id: parsedId.data, posicion: data.data.posicion }], nota: data.data.nota })); }
  catch (error) { return failure(res, error); }
});
export default router;

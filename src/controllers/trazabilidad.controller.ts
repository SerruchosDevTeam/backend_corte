import type { RequestHandler } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import { palletIdSchema } from '../schemas/pallet-operations.schema';
import { palletPermissions } from '../services/pallet-permissions.service';
import { getTrazabilidadPallet } from '../services/actividad.service';

export const trazabilidadPallet: RequestHandler = async (req, res) => {
  const id = palletIdSchema.safeParse(Number(req.params.id));
  if (!id.success) return sendError(res, 'Pallet inválido.', 400);
  try {
    // El permiso se revisa en el servidor aunque la pantalla ya oculte la sección.
    if (!(await palletPermissions(req.user!.idUsuario)).historial) {
      return sendError(res, 'Tu cargo no puede ver el historial de movimientos.', 403);
    }
    const data = await getTrazabilidadPallet(id.data);
    if (!data) return sendError(res, 'El pallet ya no existe.', 404);
    return sendSuccess(res, data);
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    console.error('Error de trazabilidad:', error);
    return sendError(res, 'No se pudo cargar el historial del pallet.', 500);
  }
};

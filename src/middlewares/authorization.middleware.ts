import { RequestHandler } from 'express';
import { sendError } from '../lib/apiResponse';
import { canAdminister } from '../services/authorization.service';

function requireAdmin(area: 'usuarios' | 'config', message: string): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!await canAdminister(req.user!.idUsuario, area, req.actor)) return sendError(res, message, 403);
      next();
    } catch { return sendError(res, 'No se pudo verificar el acceso.', 500); }
  };
}

export const requireUsuariosAdmin: RequestHandler = requireAdmin('usuarios', 'Solo el jefe de planta puede administrar usuarios.');
export const requireConfigAdmin: RequestHandler = requireAdmin('config', 'Solo el jefe de planta puede administrar la configuración.');

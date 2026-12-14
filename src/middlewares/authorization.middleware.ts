import { RequestHandler } from 'express';
import { sendError } from '../lib/apiResponse';
import { canAdminister, canRegisterPatioIngreso, canViewBitacora } from '../services/authorization.service';

function requireAdmin(area: 'usuarios' | 'config', message: string): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!await canAdminister(req.user!.idUsuario, area, req.actor)) return sendError(res, message, 403);
      next();
    } catch { return sendError(res, 'No se pudo verificar el acceso.', 500); }
  };
}

export const requireUsuariosAdmin: RequestHandler = requireAdmin('usuarios', 'Solo el Jefe de Planta puede administrar usuarios.');
export const requireConfigAdmin: RequestHandler = requireAdmin('config', 'Solo el Jefe de Planta puede administrar la configuración.');

export const requirePatioIngreso: RequestHandler = async (req, res, next) => {
  try {
    if (!await canRegisterPatioIngreso(req.user!.idUsuario)) return sendError(res, 'La cuenta no está activa.', 403);
    next();
  } catch { return sendError(res, 'No se pudo verificar el acceso.', 500); }
};

export const requireBitacoraAcceso: RequestHandler = async (req, res, next) => {
  try {
    if (!await canViewBitacora(req.user!.idUsuario, req.actor)) return sendError(res, 'Solo el Jefe de Planta y el Encargado de Calidad pueden ver la bitácora.', 403);
    next();
  } catch { return sendError(res, 'No se pudo verificar el acceso.', 500); }
};

import { RequestHandler } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import * as authService from '../services/auth.service';

export const login: RequestHandler = async (req, res) => {
  try { return sendSuccess(res, await authService.login(req.body)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    console.error('Error en /auth/login:', error);
    return sendError(res, 'Error interno del servidor', 500);
  }
};

export const getSession: RequestHandler = async (req, res) => {
  try {
    return sendSuccess(res, await authService.getSessionInfo(req.user!.idUsuario));
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendSuccess(res, { user: req.user, permisos: [], permisosVersion: '' });
  }
};

import { RequestHandler } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { profileSchema } from '../schemas/profile.schema';
import * as profileService from '../services/profile.service';

export const getProfile: RequestHandler = async (req, res) => {
  try { return sendSuccess(res, await profileService.getProfile(req.user!.idUsuario)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudo cargar el perfil.', 500);
  }
};

export const updateProfile: RequestHandler = async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 'Revise el correo, el teléfono y los requisitos de contraseña.', 400);
  try { return sendSuccess(res, await profileService.updateProfile(req.user!.idUsuario, parsed.data)); }
  catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    if (prismaErrorCode(error) === 'P2002') return sendError(res, 'Ese correo ya pertenece a otra cuenta.', 409);
    return sendError(res, 'No se pudo guardar el perfil.', 500);
  }
};

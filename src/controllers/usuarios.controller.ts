import { RequestHandler } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { UserChangeError } from '../services/user-state.service';
import { createSchema, updateSchema, estadoSchema } from '../schemas/usuarios.schema';
import * as usuariosService from '../services/usuarios.service';

export const listUsuarios: RequestHandler = async (_req, res) => {
  try {
    return sendSuccess(res, await usuariosService.listUsuarios());
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudieron cargar los usuarios.', 500);
  }
};

export const listCargos: RequestHandler = async (_req, res) => {
  try {
    return sendSuccess(res, await usuariosService.listCargosDisponibles());
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudieron cargar los cargos disponibles.', 500);
  }
};

export const createUsuario: RequestHandler = async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, parsed.error.issues.map(issue => issue.message).join(' '), 400);
  try {
    return sendSuccess(res, await usuariosService.createUsuario(parsed.data), 201);
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    if (prismaErrorCode(error) === 'P2002') {
      return sendError(res, 'Ya existe un usuario con ese correo.', 409);
    }
    return sendError(res, 'No se pudo crear el usuario.', 500);
  }
};

export const getUsuario: RequestHandler = async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'Identificador inválido.', 400);
  try {
    return sendSuccess(res, await usuariosService.getUsuario(id));
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    return sendError(res, 'No se pudo cargar el usuario.', 500);
  }
};

export const updateUsuario: RequestHandler = async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'Identificador inválido.', 400);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, parsed.error.issues.map(issue => issue.message).join(' '), 400);
  try {
    return sendSuccess(res, await usuariosService.updateUsuario(id, req.user!.idUsuario, parsed.data));
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    if (error instanceof UserChangeError) return sendError(res, error.message, error.status);
    if (prismaErrorCode(error) === 'P2002') {
      return sendError(res, 'Ya existe un usuario con ese correo.', 409);
    }
    return sendError(res, 'No se pudo actualizar el usuario.', 500);
  }
};

export const setUsuarioEstado: RequestHandler = async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'Identificador inválido.', 400);
  const parsed = estadoSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 'El estado debe ser verdadero o falso.', 400);
  try {
    return sendSuccess(res, await usuariosService.setUsuarioEstado(id, req.user!.idUsuario, parsed.data.estado));
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    if (error instanceof UserChangeError) return sendError(res, error.message, error.status);
    if (prismaErrorCode(error) === 'P2025') {
      return sendError(res, 'Usuario no encontrado.', 404);
    }
    return sendError(res, 'No se pudo cambiar el estado del usuario.', 500);
  }
};

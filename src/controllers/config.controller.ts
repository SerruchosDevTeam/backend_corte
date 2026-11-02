import { RequestHandler, Response } from 'express';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { envaseSchema, cervezaSchema, alertSchema } from '../schemas/config.schema';
import * as configService from '../services/config.service';

function failure(res: Response, error: unknown) {
  if (error instanceof ServiceError) return sendError(res, error.message, error.status);
  if (prismaErrorCode(error) === 'P2002') return sendError(res, 'Ya existe un registro con ese nombre.', 409);
  if (prismaErrorCode(error) === 'P2025') return sendError(res, 'El registro ya no existe. Actualice la página.', 404);
  return sendError(res, 'No se pudo guardar la configuración.', 500);
}

export const listPermisos: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await configService.listPermisos()); }
  catch { return sendError(res, 'No se pudieron cargar los permisos.', 500); }
};

export const updatePermiso: RequestHandler = async (req, res) => {
  const idTipoUsuario = Number(req.params.idTipoUsuario), idPermiso = Number(req.params.idPermiso);
  const validIds = [idTipoUsuario, idPermiso].every(id => Number.isSafeInteger(id) && id > 0);
  if (!validIds || typeof req.body?.activo !== 'boolean' || Object.keys(req.body).some(key => key !== 'activo')) {
    return sendError(res, 'Indique un cargo, un permiso y el estado activo o inactivo.', 400);
  }
  try { return sendSuccess(res, await configService.setPermiso(idTipoUsuario, idPermiso, req.body.activo)); }
  catch (error) { return failure(res, error); }
};

export const listEnvases: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await configService.listEnvases()); }
  catch { return sendError(res, 'No se pudieron cargar los envases.', 500); }
};

export const listCervezas: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await configService.listCervezas()); }
  catch { return sendError(res, 'No se pudieron cargar las cervezas.', 500); }
};

function saveCatalog(resource: 'envases' | 'cervezas', updating: boolean): RequestHandler {
  return async (req, res) => {
    const id = Number('id' in req.params ? req.params.id : undefined);
    if (updating && (!Number.isSafeInteger(id) || id < 1)) return sendError(res, 'Identificador inválido.', 400);
    try {
      if (resource === 'envases') {
        const parsed = envaseSchema.safeParse(updating ? req.body : { ...req.body, activo: true });
        if (!parsed.success) return sendError(res, 'Ingrese un nombre de envase válido (hasta 100 caracteres) y su estado.', 400);
        return sendSuccess(res, await configService.saveEnvase(parsed.data, updating ? id : undefined), updating ? 200 : 201);
      }
      const parsed = cervezaSchema.safeParse(updating ? req.body : { ...req.body, activo: true });
      if (!parsed.success) return sendError(res, 'Ingrese un nombre válido, vida útil y horas fuera de cámara como enteros positivos.', 400);
      return sendSuccess(res, await configService.saveCerveza(parsed.data, updating ? id : undefined), updating ? 200 : 201);
    } catch (error) { return failure(res, error); }
  };
}

export const createEnvase: RequestHandler = saveCatalog('envases', false);
export const updateEnvase: RequestHandler = saveCatalog('envases', true);
export const createCerveza: RequestHandler = saveCatalog('cervezas', false);
export const updateCerveza: RequestHandler = saveCatalog('cervezas', true);

export const listAlertas: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await configService.listAlertas()); }
  catch { return sendError(res, 'No se pudieron cargar los tipos de alerta.', 500); }
};

function saveAlerta(updating: boolean): RequestHandler {
  return async (req, res) => {
    const parsed = alertSchema.safeParse(updating ? req.body : { ...req.body, activo: true });
    if (!parsed.success) return sendError(res, 'Revise el nombre, tipo y umbral (número entero mayor o igual a cero).', 400);
    const clave = updating ? String('clave' in req.params ? req.params.clave : '') : undefined;
    try { return sendSuccess(res, await configService.saveAlerta(parsed.data, clave), updating ? 200 : 201); }
    catch (error) { return failure(res, error); }
  };
}

export const createAlerta: RequestHandler = saveAlerta(false);
export const updateAlerta: RequestHandler = saveAlerta(true);

export function changeEstado(resource: 'envases' | 'cervezas' | 'alertas'): RequestHandler {
  return async (req, res) => {
    const id = String(req.params.id ?? req.params.clave ?? '');
    const validId = resource === 'alertas'
      ? id.startsWith('CONFIG_ALERTA_') && id.length <= 100
      : Number.isSafeInteger(Number(id)) && Number(id) > 0;
    if (!validId || typeof req.body?.activo !== 'boolean' || Object.keys(req.body).some(key => key !== 'activo')) {
      return sendError(res, 'Indique un identificador válido y el estado activo o inactivo.', 400);
    }
    try { return sendSuccess(res, await configService.setEstado(resource, id, req.body.activo)); }
    catch (error) { return failure(res, error); }
  };
}

export const listColoresCervezas: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await configService.listColoresCervezas()); }
  catch { return sendError(res, 'No se pudieron cargar los colores de cerveza.', 500); }
};

export const listCervezasActivas: RequestHandler = async (_req, res) => {
  try { return sendSuccess(res, await configService.listCervezas(true)); }
  catch { return sendError(res, 'No se pudieron cargar las cervezas activas.', 500); }
};

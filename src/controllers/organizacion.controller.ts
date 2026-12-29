import { Request, Response } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { ServiceError } from '../lib/service-error';
import {
  deshacerPasoOrganizacionSchema,
  ejecutarPasoOrganizacionSchema,
} from '../schemas/organizacion.schema';
import {
  deshacerPasoOrganizacion,
  ejecutarPasoOrganizacion,
  obtenerPlanOrganizacion,
} from '../services/organizacion.service';

export async function getPlanOrganizacion(req: Request, res: Response) {
  try {
    const plan = await obtenerPlanOrganizacion(req.user!.idUsuario);
    return sendSuccess(res, plan);
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    console.error('Error al calcular el plan de organización:', error);
    return sendError(res, 'No se pudo calcular el plan de organización. Intenta nuevamente o avisa al PO.', 500);
  }
}

export async function postEjecutarPasoOrganizacion(req: Request, res: Response) {
  const parsed = ejecutarPasoOrganizacionSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues.map(i => i.message).join(' · ');
    return sendError(res, msg || 'Datos de paso inválidos.', 400);
  }
  try {
    const result = await ejecutarPasoOrganizacion(req.user!.idUsuario, parsed.data);
    return sendSuccess(res, result);
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    console.error('Error al ejecutar el paso de organización:', error);
    return sendError(res, 'No se pudo guardar el paso de organización. Intenta nuevamente.', 500);
  }
}

export async function postDeshacerPasoOrganizacion(req: Request, res: Response) {
  const parsed = deshacerPasoOrganizacionSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues.map(i => i.message).join(' · ');
    return sendError(res, msg || 'Datos inválidos para deshacer el paso.', 400);
  }
  try {
    const result = await deshacerPasoOrganizacion(req.user!.idUsuario, parsed.data);
    return sendSuccess(res, result);
  } catch (error) {
    if (error instanceof ServiceError) return sendError(res, error.message, error.status);
    console.error('Error al deshacer el paso de organización:', error);
    return sendError(res, 'No se pudo deshacer el paso de organización. Intenta nuevamente.', 500);
  }
}

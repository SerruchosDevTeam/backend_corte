import { prisma } from '../lib/prisma';
import { isPlantChief } from './user-state.service';

export async function canAdminister(actorId: number, area: 'usuarios' | 'config', authenticatedActor?: Express.Request['actor']) {
  const actor = authenticatedActor ?? await prisma.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) return false;
  // Conserva la comparación usada por cada módulo antes de la separación de capas.
  return area === 'usuarios'
    ? actor.tipoUsuario.nombreTipo.toLowerCase() === 'jefe de planta'
    : isPlantChief(actor.tipoUsuario.nombreTipo);
}

// HU-09 CA-01: todos los cargos registran ingresos en Patio; solo se exige una cuenta activa.
export async function canRegisterPatioIngreso(actorId: number, db = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId } });
  return !!actor?.estado;
}

// HU-19 (CA-08): la bitácora la ven solo Jefe de Planta y Encargado de Calidad.
export async function canViewBitacora(actorId: number, authenticatedActor?: Express.Request['actor']) {
  const actor = authenticatedActor ?? await prisma.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) return false;
  const cargo = actor.tipoUsuario.nombreTipo.toLowerCase();
  return cargo === 'jefe de planta' || cargo.includes('calidad');
}

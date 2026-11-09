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

export async function canRegisterPatioIngreso(actorId: number, db = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  return !!actor?.estado && isPlantChief(actor.tipoUsuario.nombreTipo);
}

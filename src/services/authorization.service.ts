import { prisma } from '../lib/prisma';
import { isPlantChief } from './user-state.service';
import { leerPermisosCargoSiExisten } from './config-permisos.service';

export async function canAdminister(actorId: number, area: 'usuarios' | 'config', authenticatedActor?: Express.Request['actor']) {
  const actor = authenticatedActor ?? await prisma.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) return false;
  const esJefe = area === 'usuarios'
    ? actor.tipoUsuario.nombreTipo.toLowerCase() === 'jefe de planta'
    : isPlantChief(actor.tipoUsuario.nombreTipo);
  if (esJefe) return true;

  // Si el cargo recibió el permiso dinámicamente desde Configuración, habilitar acceso.
  const idTipoUsuario = (actor as { idTipoUsuario?: number }).idTipoUsuario
    ?? (await prisma.usuario.findUnique({ where: { idUsuario: actorId }, select: { idTipoUsuario: true } }))?.idTipoUsuario;
  if (!idTipoUsuario) return false;
  const permisos = await leerPermisosCargoSiExisten(idTipoUsuario);
  if (!permisos) return false;
  return area === 'usuarios'
    ? permisos.has('Administrar usuarios')
    : permisos.has('Configuración');
}

// HU-09 CA-01: todos los cargos registran ingresos en Patio; solo se exige una cuenta activa.
export async function canRegisterPatioIngreso(actorId: number, db = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId } });
  return !!actor?.estado;
}

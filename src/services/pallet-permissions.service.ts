import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';

// Deben coincidir con prisma/permisos.ts. Cada cargo los recibe desde Configuración.
export const PERMISO_REORGANIZAR = 'pallets.reorganizar';
export const PERMISO_EDITAR = 'pallets.editar';

export const actorConPermisos = { tipoUsuario: { include: { permisos: { include: { permiso: true } } } } } as const;

type ActorConPermisos = { tipoUsuario: { permisos: { permiso: { nombrePermiso: string } }[] } };
export const tienePermiso = (actor: ActorConPermisos, permiso: string) =>
  actor.tipoUsuario.permisos.some(p => p.permiso.nombrePermiso === permiso);

export async function palletPermissions(actorId: number, db: Pick<Prisma.TransactionClient, 'usuario'> = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, include: actorConPermisos });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
  return { editar: tienePermiso(actor, PERMISO_EDITAR), reorganizar: tienePermiso(actor, PERMISO_REORGANIZAR) };
}

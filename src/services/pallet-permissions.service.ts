import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { isPlantChief } from './user-state.service';

export async function palletPermissions(actorId: number, db: Pick<Prisma.TransactionClient, 'usuario'> = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
  return { editar: isPlantChief(actor.tipoUsuario.nombreTipo) };
}

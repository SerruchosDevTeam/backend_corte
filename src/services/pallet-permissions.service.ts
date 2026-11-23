import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';

export const canManagePallets = (name: string) =>
  ['jefe de planta', 'calidad', 'encargado', 'encargado de calidad'].includes(name.trim().toLowerCase());

// HU-08: el historial de movimientos y los pallets del lote son para Calidad y Jefe de planta.
export const canViewHistory = (name: string) =>
  ['calidad', 'jefe de planta'].includes(name.trim().toLowerCase());

export async function palletPermissions(actorId: number, db: Pick<Prisma.TransactionClient, 'usuario'> = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
  const permitido = canManagePallets(actor.tipoUsuario.nombreTipo);
  return {editar: permitido, reorganizar: permitido, historial: canViewHistory(actor.tipoUsuario.nombreTipo)};
}

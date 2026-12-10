import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';

// HU-09 CA-14: editar y eliminar pallets solo lo hacen Encargado de calidad y Jefe de Planta.
export const canEditPallets = (name: string) => ['jefe de planta', 'encargado de calidad', 'calidad'].includes(name.trim().toLowerCase());

// HU-12 CA-04: todos los cargos con cuenta activa pueden reorganizar la cámara.
export const canManagePallets = (_name?: string) => true;

// HU-08: el historial de movimientos y los pallets del lote son visibles para todos los cargos.
export const canViewHistory = (_name?: string) => true;

export async function palletPermissions(actorId: number, db: Pick<Prisma.TransactionClient, 'usuario'> = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
  const permitido = canManagePallets(actor.tipoUsuario.nombreTipo);
  return {editar: canEditPallets(actor.tipoUsuario.nombreTipo), reorganizar: permitido, historial: canViewHistory(actor.tipoUsuario.nombreTipo)};
}

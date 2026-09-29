import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export class UserChangeError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export const isPlantChief = (name: string) => name.trim().toLowerCase() === 'jefe de planta';

export async function protectLastChief(tx: Prisma.TransactionClient, current: {
  estado: boolean; tipoUsuario: { nombreTipo: string };
}, nextActive: boolean, nextRole: string) {
  if (!current.estado || !isPlantChief(current.tipoUsuario.nombreTipo) || (nextActive && isPlantChief(nextRole))) return;
  const activeUsers = await tx.usuario.findMany({
    where: { estado: true }, select: { tipoUsuario: { select: { nombreTipo: true } } },
  });
  if (activeUsers.filter(user => isPlantChief(user.tipoUsuario.nombreTipo)).length <= 1) {
    throw new UserChangeError('No se puede desactivar ni cambiar el cargo del último jefe de planta activo. Debe permanecer al menos un jefe de planta activo en el sistema.');
  }
}

// El conteo y el cambio se confirman juntos; se reintenta si dos cambios compiten.
export async function changeUser<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await prisma.$transaction(operation, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
    catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        if (attempt < 2) continue;
        throw new UserChangeError('Otro administrador está modificando usuarios. Vuelva a intentarlo.');
      }
      throw error;
    }
  }
}

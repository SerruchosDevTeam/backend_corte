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
  const roles = await tx.tipoUsuario.findMany({
    select: { nombreTipo: true, _count: { select: { usuarios: { where: { estado: true } } } } },
  });
  const activeChiefs = roles.reduce((total, role) => total + (isPlantChief(role.nombreTipo) ? role._count.usuarios : 0), 0);
  if (activeChiefs <= 1) {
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

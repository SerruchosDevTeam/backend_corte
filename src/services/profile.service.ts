import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import type { ProfileInput } from '../schemas/profile.schema';
const select = { idUsuario: true, rut: true, nombre: true, apellidoPaterno: true, apellidoMaterno: true, correo: true, telefono: true, estado: true, tipoUsuario: { select: { nombreTipo: true } } } satisfies Prisma.UsuarioSelect;

export async function getProfile(actorId: number) {
  const user = await prisma.usuario.findUnique({ where: { idUsuario: actorId }, select });
  if (!user?.estado) throw new ServiceError('La cuenta no está disponible.', 403);
  return user;
}

export async function updateProfile(actorId: number, data: ProfileInput) {
  const current = await prisma.usuario.findUnique({ where: { idUsuario: actorId } });
  if (!current?.estado) throw new ServiceError('La cuenta no está disponible.', 403);
  if (data.password && (!data.currentPassword || !await bcrypt.compare(data.currentPassword, current.contrasena))) {
    throw new ServiceError('La contraseña actual es incorrecta.', 400);
  }
  const user = await prisma.usuario.update({
    where: { idUsuario: current.idUsuario }, data: {
      correo: data.correo, telefono: data.telefono || null,
      ...(data.password ? { contrasena: await bcrypt.hash(data.password, 12) } : {}),
    }, select
  });
  return user;
}

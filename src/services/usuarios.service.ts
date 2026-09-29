import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { changeUser, protectLastChief, UserChangeError } from './user-state.service';
import type { CreateUsuarioInput, UpdateUsuarioInput } from '../schemas/usuarios.schema';

const select = {
  idUsuario: true, rut: true, nombre: true, apellidoPaterno: true,
  apellidoMaterno: true, correo: true, telefono: true, estado: true,
  tipoUsuario: { select: { nombreTipo: true } },
} satisfies Prisma.UsuarioSelect;

function serialize(user: Prisma.UsuarioGetPayload<{ select: typeof select }>) {
  return {
    id: user.idUsuario, rut: user.rut ?? '', nombre: user.nombre,
    apellido: [user.apellidoPaterno, user.apellidoMaterno].filter(Boolean).join(' '),
    apellido_paterno: user.apellidoPaterno, apellido_materno: user.apellidoMaterno ?? '',
    correo: user.correo, telefono: user.telefono ?? '', estado: user.estado,
    id_tipo_usuario: user.tipoUsuario.nombreTipo,
  };
}

export async function listUsuarios() {
  const users = await prisma.usuario.findMany({ select, orderBy: [{ nombre: 'asc' }, { idUsuario: 'asc' }] });
  return users.map(serialize);
}

export async function createUsuario(data: CreateUsuarioInput) {
  const nombreTipo = data.id_tipo_usuario === 'Jefe de plata' ? 'Jefe de planta' : data.id_tipo_usuario;
  const tipo = await prisma.tipoUsuario.findFirst({ where: { nombreTipo } });
  if (!tipo) throw new ServiceError('El tipo de usuario no está configurado en la base de datos.', 400);
  const existing = await prisma.usuario.findMany({ select: { rut: true } });
  if (existing.some(user => user.rut?.replace(/[.\-]/g, '').toUpperCase() === data.rut)) {
    throw new ServiceError('Ya existe un usuario con ese RUT.', 409);
  }
  const contrasena = await bcrypt.hash(data.rut.replace(/\D/g, '').slice(-5), 12);
  const user = await prisma.usuario.create({
    data: {
      rut: data.rut, nombre: data.nombre, apellidoPaterno: data.apellido, apellidoMaterno: data.apellido_materno || null,
      correo: data.correo, telefono: data.telefono || null,
      idTipoUsuario: tipo.idTipoUsuario, contrasena,
    }, select,
  });
  return serialize(user);
}

export async function getUsuario(id: number) {
  const user = await prisma.usuario.findUnique({ where: { idUsuario: id }, select });
  if (!user) throw new ServiceError('Usuario no encontrado.', 404);
  return serialize(user);
}

export async function updateUsuario(id: number, actorId: number, data: UpdateUsuarioInput) {
  if (id === actorId && !data.estado) throw new ServiceError('No puedes desactivar tu propia cuenta.', 403);
  const nombreTipo = data.id_tipo_usuario === 'Jefe de plata' ? 'Jefe de planta' : data.id_tipo_usuario;
  const passwordHash = data.password ? await bcrypt.hash(data.password, 12) : undefined;
  const user = await changeUser(async (tx) => {
    const current = await tx.usuario.findUnique({ where: { idUsuario: id }, include: { tipoUsuario: true } });
    if (!current) throw new UserChangeError('Usuario no encontrado.', 404);
    await protectLastChief(tx, current, data.estado, nombreTipo);
    const allowed = ['jefe de planta', 'ayudante', 'calidad', 'personal de reparto'];
    if (!allowed.includes(nombreTipo.toLowerCase()) && nombreTipo !== current.tipoUsuario.nombreTipo) {
      throw new UserChangeError('Tipo de usuario inválido.', 400);
    }
    const tipo = await tx.tipoUsuario.findFirst({ where: { nombreTipo } });
    if (!tipo) throw new UserChangeError('El tipo de usuario no está configurado en la base de datos.', 400);
    const others = await tx.usuario.findMany({ where: { idUsuario: { not: id } }, select: { rut: true } });
    if (others.some(user => user.rut?.replace(/[.\-]/g, '').toUpperCase() === data.rut)) {
      throw new UserChangeError('Ya existe un usuario con ese RUT.');
    }
    return tx.usuario.update({
      where: { idUsuario: id }, data: {
        rut: data.rut, nombre: data.nombre, apellidoPaterno: data.apellido,
        apellidoMaterno: data.apellido_materno || null, correo: data.correo,
        telefono: data.telefono || null, idTipoUsuario: tipo.idTipoUsuario, estado: data.estado,
        ...(passwordHash ? { contrasena: passwordHash } : {}),
      }, select
    });
  });
  return serialize(user);
}

export async function setUsuarioEstado(id: number, actorId: number, estado: boolean) {
  if (id === actorId && !estado) throw new ServiceError('No puedes desactivar tu propia cuenta.', 403);
  const user = await changeUser(async (tx) => {
    const current = await tx.usuario.findUnique({ where: { idUsuario: id }, include: { tipoUsuario: true } });
    if (!current) throw new UserChangeError('Usuario no encontrado.', 404);
    await protectLastChief(tx, current, estado, current.tipoUsuario.nombreTipo);
    return tx.usuario.update({ where: { idUsuario: id }, data: { estado }, select });
  });
  return serialize(user);
}

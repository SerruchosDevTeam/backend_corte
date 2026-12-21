import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { changeUser, protectLastChief, UserChangeError } from './user-state.service';
import { normalizarRut, type CreateUsuarioInput, type UpdateUsuarioInput } from '../schemas/usuarios.schema';

const select = {
  idUsuario: true, rut: true, nombre: true, apellidoPaterno: true,
  apellidoMaterno: true, correo: true, telefono: true, estado: true,
  tipoUsuario: { select: { nombreTipo: true } },
} satisfies Prisma.UsuarioSelect;

// La comparación debe aplicar la misma normalización que el formulario, incluso a RUT antiguos.
async function rutRegistrado(tx: Prisma.TransactionClient, rut: string, excluirId?: number) {
  const usuarios = await tx.usuario.findMany({
    where: excluirId === undefined ? undefined : { idUsuario: { not: excluirId } }, select: { rut: true },
  });
  return usuarios.some(user => user.rut !== null && normalizarRut(user.rut) === rut);
}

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

export async function createUsuario(actorId: number, data: CreateUsuarioInput) {
  const nombreTipo = data.id_tipo_usuario === 'Jefe de plata' ? 'Jefe de planta' : data.id_tipo_usuario;
  const contrasena = await bcrypt.hash(data.rut.replace(/\D/g, '').slice(-5), 12);
  const user = await changeUser(async tx => {
    const tipo = await tx.tipoUsuario.findFirst({ where: { nombreTipo } });
    if (!tipo) throw new ServiceError('El tipo de usuario no está configurado en la base de datos.', 400);
    if (await rutRegistrado(tx, data.rut)) throw new ServiceError('Ya existe un usuario con ese RUT.', 409);
    const created = await tx.usuario.create({
      data: {
        rut: data.rut, nombre: data.nombre, apellidoPaterno: data.apellido, apellidoMaterno: data.apellido_materno || null,
        correo: data.correo, telefono: data.telefono || null,
        idTipoUsuario: tipo.idTipoUsuario, contrasena,
      }, select,
    });
    // HU-19 (CA-01): registrar el alta del usuario en la bitácora.
    await tx.auditoria.create({
      data: { idUsuario: actorId, accion: 'CREAR', entidad: 'usuario', idEntidad: created.idUsuario, fechaHora: new Date() },
    });
    return created;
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
    const allowed = ['jefe de planta', 'ayudante', 'encargado de calidad', 'calidad', 'personal de reparto'];
    if (!allowed.includes(nombreTipo.toLowerCase()) && nombreTipo !== current.tipoUsuario.nombreTipo) {
      throw new UserChangeError('Tipo de usuario inválido.', 400);
    }
    const tipo = await tx.tipoUsuario.findFirst({ where: { nombreTipo } });
    if (!tipo) throw new UserChangeError('El tipo de usuario no está configurado en la base de datos.', 400);
    if (await rutRegistrado(tx, data.rut, id)) {
      throw new UserChangeError('Ya existe un usuario con ese RUT.');
    }
    const updated = await tx.usuario.update({
      where: { idUsuario: id }, data: {
        rut: data.rut, nombre: data.nombre, apellidoPaterno: data.apellido,
        apellidoMaterno: data.apellido_materno || null, correo: data.correo,
        telefono: data.telefono || null, idTipoUsuario: tipo.idTipoUsuario, estado: data.estado,
        ...(passwordHash ? { contrasena: passwordHash } : {}),
      }, select
    });
    // HU-19 (CA-01): registrar la edición del usuario en la bitácora.
    await tx.auditoria.create({
      data: { idUsuario: actorId, accion: 'EDITAR', entidad: 'usuario', idEntidad: updated.idUsuario, fechaHora: new Date() },
    });
    return updated;
  });
  return serialize(user);
}

export async function setUsuarioEstado(id: number, actorId: number, estado: boolean) {
  if (id === actorId && !estado) throw new ServiceError('No puedes desactivar tu propia cuenta.', 403);
  const user = await changeUser(async (tx) => {
    const current = await tx.usuario.findUnique({ where: { idUsuario: id }, include: { tipoUsuario: true } });
    if (!current) throw new UserChangeError('Usuario no encontrado.', 404);
    await protectLastChief(tx, current, estado, current.tipoUsuario.nombreTipo);
    const updated = await tx.usuario.update({ where: { idUsuario: id }, data: { estado }, select });
    // HU-19 (CA-01): registrar el cambio de estado del usuario en la bitácora.
    await tx.auditoria.create({
      data: { idUsuario: actorId, accion: estado ? 'ACTIVAR' : 'DESACTIVAR', entidad: 'usuario', idEntidad: updated.idUsuario, fechaHora: new Date() },
    });
    return updated;
  });
  return serialize(user);
}
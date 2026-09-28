import { changeUser, protectLastChief, UserChangeError } from '../lib/user-state';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { requireAuth } from '../middlewares/auth.middleware';

const router = Router();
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

router.use(requireAuth);
router.use(async (req, res, next) => {
  try {
    const user = await prisma.usuario.findUnique({
      where: { idUsuario: req.user!.idUsuario }, include: { tipoUsuario: true },
    });
    if (!user?.estado || user.tipoUsuario.nombreTipo.toLowerCase() !== 'jefe de planta') {
      sendError(res, 'Solo el jefe de planta puede administrar usuarios.', 403);
      return;
    }
    next();
  } catch {
    sendError(res, 'No se pudo verificar el acceso.', 500);
  }
});

router.get('/', async (_req, res) => {
  try {
    const users = await prisma.usuario.findMany({ select, orderBy: [{ nombre: 'asc' }, { idUsuario: 'asc' }] });
    return sendSuccess(res, users.map(serialize));
  } catch {
    return sendError(res, 'No se pudieron cargar los usuarios.', 500);
  }
});

const createSchema = z.object({
  rut: z.string().trim().transform(value => value.replace(/[.\-]/g, '').toUpperCase())
    .pipe(z.string().regex(/^\d{7,8}[\dK]$/, 'Ingrese un RUT válido.')),
  nombre: z.string().trim().min(1).max(100),
  apellido: z.string().trim().min(1).max(100),
  apellido_materno: z.string().trim().max(100).optional(),
  correo: z.string().trim().toLowerCase().email().max(150),
  telefono: z.string().trim().max(30),
  id_tipo_usuario: z.enum(['Jefe de plata', 'Ayudante', 'Calidad', 'Personal de reparto']),
});

router.post('/', async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, parsed.error.issues.map(issue => issue.message).join(' '), 400);
  const data = parsed.data;
  // La etiqueta del formulario corresponde al cargo Jefe de planta en la BD.
  const nombreTipo = data.id_tipo_usuario === 'Jefe de plata' ? 'Jefe de planta' : data.id_tipo_usuario;
  try {
    const tipo = await prisma.tipoUsuario.findFirst({ where: { nombreTipo } });
    if (!tipo) return sendError(res, 'El tipo de usuario no está configurado en la base de datos.', 400);
    const existing = await prisma.usuario.findMany({ select: { rut: true } });
    if (existing.some(user => user.rut?.replace(/[.\-]/g, '').toUpperCase() === data.rut)) {
      return sendError(res, 'Ya existe un usuario con ese RUT.', 409);
    }
    const contrasena = await bcrypt.hash(data.rut.replace(/\D/g, '').slice(-5), 12);
    const user = await prisma.usuario.create({
      data: {
        rut: data.rut, nombre: data.nombre, apellidoPaterno: data.apellido, apellidoMaterno: data.apellido_materno || null,
        correo: data.correo, telefono: data.telefono || null,
        idTipoUsuario: tipo.idTipoUsuario, contrasena,
      }, select,
    });
    return sendSuccess(res, serialize(user), 201);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return sendError(res, 'Ya existe un usuario con ese correo.', 409);
    }
    return sendError(res, 'No se pudo crear el usuario.', 500);
  }
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'Identificador inválido.', 400);
  try {
    const user = await prisma.usuario.findUnique({ where: { idUsuario: id }, select });
    if (!user) return sendError(res, 'Usuario no encontrado.', 404);
    return sendSuccess(res, serialize(user));
  } catch { return sendError(res, 'No se pudo cargar el usuario.', 500); }
});

const updateSchema = createSchema.extend({
  id_tipo_usuario: z.string().trim().min(1).max(100),
  estado: z.boolean(),
  password: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres.').max(72).optional(),
}).strict();

router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'Identificador inválido.', 400);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, parsed.error.issues.map(issue => issue.message).join(' '), 400);
  const data = parsed.data;
  if (id === req.user!.idUsuario && !data.estado) return sendError(res, 'No puedes desactivar tu propia cuenta.', 403);
  const nombreTipo = data.id_tipo_usuario === 'Jefe de plata' ? 'Jefe de planta' : data.id_tipo_usuario;
  try {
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
      return tx.usuario.update({ where: { idUsuario: id }, data: {
        rut: data.rut, nombre: data.nombre, apellidoPaterno: data.apellido,
        apellidoMaterno: data.apellido_materno || null, correo: data.correo,
        telefono: data.telefono || null, idTipoUsuario: tipo.idTipoUsuario, estado: data.estado,
        ...(passwordHash ? { contrasena: passwordHash } : {}),
      }, select });
    });
    return sendSuccess(res, serialize(user));
  } catch (error) {
    if (error instanceof UserChangeError) return sendError(res, error.message, error.status);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return sendError(res, 'Ya existe un usuario con ese correo.', 409);
    }
    return sendError(res, 'No se pudo actualizar el usuario.', 500);
  }
});

const estadoSchema = z.object({ estado: z.boolean() }).strict();

router.patch('/:id/estado', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return sendError(res, 'Identificador inválido.', 400);
  const parsed = estadoSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 'El estado debe ser verdadero o falso.', 400);
  if (id === req.user!.idUsuario && !parsed.data.estado) return sendError(res, 'No puedes desactivar tu propia cuenta.', 403);
  try {
    const user = await changeUser(async (tx) => {
      const current = await tx.usuario.findUnique({ where: { idUsuario: id }, include: { tipoUsuario: true } });
      if (!current) throw new UserChangeError('Usuario no encontrado.', 404);
      await protectLastChief(tx, current, parsed.data.estado, current.tipoUsuario.nombreTipo);
      return tx.usuario.update({ where: { idUsuario: id }, data: { estado: parsed.data.estado }, select });
    });
    return sendSuccess(res, serialize(user));
  } catch (error) {
    if (error instanceof UserChangeError) return sendError(res, error.message, error.status);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return sendError(res, 'Usuario no encontrado.', 404);
    }
    return sendError(res, 'No se pudo cambiar el estado del usuario.', 500);
  }
});

export default router;

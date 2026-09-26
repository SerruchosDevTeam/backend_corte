import { Router } from 'express';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middlewares/auth.middleware';
import { sendError, sendSuccess } from '../lib/apiResponse';

const router = Router();
const select = { idUsuario: true, rut: true, nombre: true, apellidoPaterno: true, apellidoMaterno: true, correo: true, telefono: true, estado: true, tipoUsuario: { select: { nombreTipo: true } } } satisfies Prisma.UsuarioSelect;
router.use(requireAuth);
router.get('/', async (req, res) => {
  try {
    const user = await prisma.usuario.findUnique({ where: { idUsuario: req.user!.idUsuario }, select });
    if (!user?.estado) return sendError(res, 'La cuenta no está disponible.', 403);
    return sendSuccess(res, user);
  } catch { return sendError(res, 'No se pudo cargar el perfil.', 500); }
});
const schema = z.object({
  correo: z.string().trim().toLowerCase().email().max(150),
  telefono: z.string().trim().max(30),
  currentPassword: z.string().min(1).max(72).optional(),
  password: z.string().min(12).max(72).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/).optional(),
}).strict();
router.put('/', async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 'Revise el correo, el teléfono y los requisitos de contraseña.', 400);
  const data = parsed.data;
  try {
    const current = await prisma.usuario.findUnique({ where: { idUsuario: req.user!.idUsuario } });
    if (!current?.estado) return sendError(res, 'La cuenta no está disponible.', 403);
    if (data.password && (!data.currentPassword || !await bcrypt.compare(data.currentPassword, current.contrasena))) {
      return sendError(res, 'La contraseña actual es incorrecta.', 400);
    }
    const user = await prisma.usuario.update({ where: { idUsuario: current.idUsuario }, data: {
      correo: data.correo, telefono: data.telefono || null,
      ...(data.password ? { contrasena: await bcrypt.hash(data.password, 12) } : {}),
    }, select });
    return sendSuccess(res, user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return sendError(res, 'Ese correo ya pertenece a otra cuenta.', 409);
    return sendError(res, 'No se pudo guardar el perfil.', 500);
  }
});
export default router;

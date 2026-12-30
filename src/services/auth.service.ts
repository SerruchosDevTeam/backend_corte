import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import type { LoginInput } from '../schemas/auth.schema';
import { obtenerPermisosDeCargo } from './config-permisos.service';

export const TIPO_A_ROL: Record<string, string> = {
  'Jefe de planta': 'JEFE_PLANTA',
  'Personal de reparto': 'PERSONAL_REPARTO',
  'Encargado de calidad': 'ENCARGADO_CALIDAD',
  'Calidad': 'ENCARGADO_CALIDAD', // nombre anterior, hasta correr pnpm db:cargo-calidad
  'Ayudante': 'OPERARIO',
  'Operario': 'OPERARIO',
  'Encargado': 'OPERARIO', // cargo anterior, hasta correr pnpm db:cargo-calidad
};

export function mapTipoUsuarioARol(nombreTipo: string): string {
  if (TIPO_A_ROL[nombreTipo]) return TIPO_A_ROL[nombreTipo];
  const norm = nombreTipo.trim().toLowerCase();
  if (norm === 'jefe de planta') return 'JEFE_PLANTA';
  if (norm === 'encargado de calidad' || norm === 'calidad') return 'ENCARGADO_CALIDAD';
  if (norm === 'personal de reparto') return 'PERSONAL_REPARTO';
  return 'OPERARIO';
}

export async function getSessionInfo(idUsuario: number) {
  const user = await prisma.usuario.findUnique({
    where: { idUsuario },
    include: { tipoUsuario: true },
  });
  if (!user || !user.estado) {
    throw new ServiceError('Cuenta desactivada o inexistente', 403);
  }
  const nombreTipo = user.tipoUsuario?.nombreTipo ?? 'Operario';
  const rol = mapTipoUsuarioARol(nombreTipo);
  const { permisos, permisosVersion } = await obtenerPermisosDeCargo(user.idTipoUsuario, nombreTipo);
  return {
    user: {
      idUsuario: user.idUsuario,
      rut: user.rut,
      correo: user.correo,
      rol,
      cargo: nombreTipo,
    },
    permisos,
    permisosVersion,
  };
}

export async function login({ identificador, password }: LoginInput) {

  const cleanId = String(identificador).trim();

  // Limpiar el RUT (quitar puntos y guiones por si el usuario lo ingresó con formato)
  const rutLimpio = cleanId.replace(/[.\-]/g, '');

  // Buscar en la BD por RUT o por Correo electrónico
  const user = await prisma.usuario.findFirst({
    where: {
      OR: [
        { rut: cleanId },
        { rut: rutLimpio },
        { correo: cleanId.toLowerCase() },
      ],
      estado: true, // solo usuarios activos
    },
    include: {
      tipoUsuario: true,
    },
  });

  if (!user) {
    throw new ServiceError('Credenciales incorrectas o usuario inactivo', 401);
  }

  // Validar la contraseña contra el hash de bcrypt
  const passwordValida = await bcrypt.compare(password, user.contrasena);
  if (!passwordValida) {
    throw new ServiceError('Credenciales incorrectas', 401);
  }

  // Determinar el rol de la aplicación
  const nombreTipo = user.tipoUsuario?.nombreTipo ?? 'Operario';
  const appRole = mapTipoUsuarioARol(nombreTipo);

  // Generar el token JWT (Capa de Seguridad 2)
  const secret = process.env.JWT_SECRET || 'corte_jwt_secret_key_2024_secure';
  const token = jwt.sign(
    {
      idUsuario: user.idUsuario,
      rut: user.rut,
      correo: user.correo,
      rol: appRole,
    },
    secret,
    { expiresIn: (process.env.JWT_EXPIRES_IN as any) || '8h' }
  );

  // Responder con los datos (NUNCA devolver la contraseña)
  return {
    token,
    role: appRole,
    rut: user.rut,
    user: {
      id: user.idUsuario,
      nombre: user.nombre,
      apellido: user.apellidoPaterno,
      correo: user.correo,
      rut: user.rut,
      rol: appRole,
    },
  };
}

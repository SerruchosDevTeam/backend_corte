import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import type { LoginInput } from '../schemas/auth.schema';

const TIPO_A_ROL: Record<string, string> = {
  'Jefe de planta': 'JEFE_PLANTA',
  'Personal de reparto': 'PERSONAL_REPARTO',
  'Encargado de calidad': 'ENCARGADO_CALIDAD',
  'Calidad': 'ENCARGADO_CALIDAD', // nombre anterior, hasta correr pnpm db:cargo-calidad
  'Ayudante': 'OPERARIO',
  'Operario': 'OPERARIO',
  'Encargado': 'OPERARIO', // cargo anterior, hasta correr pnpm db:cargo-calidad
};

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

  // HU-19 (CA-01): registrar el inicio de sesión en la bitácora.
  await prisma.auditoria.create({
    data: {
      idUsuario: user.idUsuario,
      accion: 'LOGIN',
      entidad: 'sesion',
      idEntidad: user.idUsuario,
      fechaHora: new Date(),
    },
  });

  // Determinar el rol de la aplicación
  const nombreTipo = user.tipoUsuario?.nombreTipo ?? 'Operario';
  const appRole = TIPO_A_ROL[nombreTipo] ?? 'JEFE_PLANTA';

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
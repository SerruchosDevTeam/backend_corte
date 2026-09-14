import { Router, Request, Response } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { validate } from '../middlewares/validate.middleware';
import { requireAuth } from '../middlewares/auth.middleware';

const router = Router();

// Mapeo entre nombre de tipo en la BD y el rol del Frontend
const TIPO_A_ROL: Record<string, string> = {
    'Jefe de planta': 'JEFE_PLANTA',
    'Personal de reparto': 'PERSONAL_REPARTO',
    'Calidad': 'OPERARIO',
    'Ayudante': 'OPERARIO',
    'Operario': 'OPERARIO',
    'Encargado': 'ENCARGADO',
};

// 1. Esquema de validación Zod: acepta identificador (RUT o Correo) y password
const loginSchema = z.object({
    body: z.object({
        identificador: z.string().min(1, 'Debe ingresar su RUT o Correo'),
        password: z.string().min(1, 'Debe ingresar su contraseña'),
    }),
});

// 2. Endpoint POST /login
router.post('/login', validate(loginSchema), async (req: Request, res: Response) => {
    const { identificador, password } = req.body;
    const cleanId = String(identificador).trim();

    // Limpiar el RUT (quitar puntos y guiones por si el usuario lo ingresó con formato)
    const rutLimpio = cleanId.replace(/[.\-]/g, '');

    try {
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
            return sendError(res, 'Credenciales incorrectas o usuario inactivo', 401);
        }

        // Validar la contraseña contra el hash de bcrypt
        const passwordValida = await bcrypt.compare(password, user.contrasena);
        if (!passwordValida) {
            return sendError(res, 'Credenciales incorrectas', 401);
        }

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
        return sendSuccess(res, {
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
        });
    } catch (error) {
        console.error('Error en /auth/login:', error);
        return sendError(res, 'Error interno del servidor', 500);
    }
});

// 3. Endpoint GET /me (para validar y restaurar sesión)
router.get('/me', requireAuth, (req: Request, res: Response) => {
    return sendSuccess(res, {
        user: req.user,
    });
});

export default router;

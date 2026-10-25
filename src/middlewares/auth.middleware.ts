import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { sendError } from '../lib/apiResponse';
import { prisma } from '../lib/prisma';

export interface TokenPayload {
    idUsuario: number;
    rut: string | null;
    correo: string;
    rol: string;
}

// Extender la interfaz Request de Express para guardar req.user
declare global {
    namespace Express {
        interface Request {
            user?: TokenPayload;
            actor?: { estado: boolean; tipoUsuario: { nombreTipo: string } };
        }
    }
}

export const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;

    if (!token) {
        sendError(res, 'Token de autenticación requerido', 401);
        return;
    }

    const secret = process.env.JWT_SECRET || 'corte_jwt_secret_key_2024_secure';

    let decoded: TokenPayload;
    try {
        decoded = jwt.verify(token, secret) as TokenPayload;
    } catch {
        sendError(res, 'Token inválido o expirado', 401);
        return;
    }

    try {
        const user = await prisma.usuario.findUnique({
            where: { idUsuario: decoded.idUsuario },
            select: { estado: true, tipoUsuario: { select: { nombreTipo: true } } },
        });
        if (!user?.estado) {
            sendError(res, 'Tu cuenta está inactiva. Contacta al Jefe de planta.', 403);
            return;
        }
        req.user = decoded;
        req.actor = user;
        next();
    } catch {
        sendError(res, 'No se pudo validar el estado de la cuenta.', 500);
    }
};

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { sendError } from '../lib/apiResponse';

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
        }
    }
}

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;

    if (!token) {
        sendError(res, 'Token de autenticación requerido', 401);
        return;
    }

    const secret = process.env.JWT_SECRET || 'corte_jwt_secret_key_2024_secure';

    try {
        const decoded = jwt.verify(token, secret) as TokenPayload;
        req.user = decoded;
        next();
    } catch {
        sendError(res, 'Token inválido o expirado', 401);
    }
};

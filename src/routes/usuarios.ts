import { Router, Request, Response } from 'express';
import { string, z } from 'zod';
import { validate } from '../middlewares/validate.middleware';
import { sendSuccess } from '../lib/apiResponse';

const router = Router();

// 1. Definimos las reglas estricta de lo que esperamos en el body
const crearUsuarioSchema = z.object({
    body: z.object({
        nombre: z.string().min(3, "El nombre debe tener al menos 3 caracteres"),
        correo: z.string().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Debe ser un email válido"),
        telefono: string().regex(/^9\d{8}$/, "Debe ser un número chileno válido empezando con 9 de largo 9 en total")
    })
});

// 2. Pasamos el esquema por el middleware antes de nuestro controlador
router.post('/', validate(crearUsuarioSchema), (req: Request, res: Response) => {
    // Si llegamos a este punto, Zod ya validó todo.
    // req.body tiene exactamente el formato esperado y tipado correcto.

    const { nombre, correo, telefono } = req.body;

    // Procesamos la lógica...

    return sendSuccess(res, {
        mensaje: "Usuario creado exitosamente",
        usuario: { nombre, correo, telefono }
    }, 201);
});

export default router;

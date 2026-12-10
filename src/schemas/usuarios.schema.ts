import { z } from 'zod';

export const normalizarRut = (value: string) => value.replace(/[.\-]/g, '').toUpperCase();

export const createSchema = z.object({
  rut: z.string().trim().transform(normalizarRut)
    .pipe(z.string().regex(/^\d{7,8}[\dK]$/, 'Ingrese un RUT válido.')),
  nombre: z.string().trim().min(1).max(100),
  apellido: z.string().trim().min(1).max(100),
  apellido_materno: z.string().trim().max(100).optional(),
  correo: z.string().trim().toLowerCase().email().max(150),
  telefono: z.string().trim().max(30),
  id_tipo_usuario: z.enum(['Jefe de plata', 'Ayudante', 'Encargado de calidad', 'Personal de reparto']),
});

export const updateSchema = createSchema.extend({
  id_tipo_usuario: z.string().trim().min(1).max(100),
  estado: z.boolean(),
  password: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres.').max(72).optional(),
}).strict();

export const estadoSchema = z.object({ estado: z.boolean() }).strict();
export type CreateUsuarioInput = z.infer<typeof createSchema>;
export type UpdateUsuarioInput = z.infer<typeof updateSchema>;

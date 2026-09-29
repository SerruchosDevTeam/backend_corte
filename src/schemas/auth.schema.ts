import { z } from 'zod';

export const loginSchema = z.object({
  body: z.object({
    identificador: z.string().min(1, 'Debe ingresar su RUT o Correo'),
    password: z.string().min(1, 'Debe ingresar su contraseña'),
  }),
});

export type LoginInput = z.infer<typeof loginSchema>["body"];

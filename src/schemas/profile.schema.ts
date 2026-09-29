import { z } from 'zod';

export const profileSchema = z.object({
  correo: z.string().trim().toLowerCase().email().max(150),
  telefono: z.string().trim().max(30),
  currentPassword: z.string().min(1).max(72).optional(),
  password: z.string().min(12).max(72).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/).optional(),
}).strict();

export type ProfileInput = z.infer<typeof profileSchema>;

import { z } from 'zod';

export const patioIngresoSchema = z.object({
  codigoLote: z.string().trim().min(1).max(50),
  idCerveza: z.number().int().positive(),
  envase: z.enum(['Lata', 'Barril']),
  cantidad: z.number().int().min(1).max(60),
  numeroPallets: z.number().int().min(1).max(999),
  fechaEnvasado: z.iso.datetime(),
  notaCalidad: z.string().trim().max(2000),
}).strict();

export type PatioIngresoInput = z.infer<typeof patioIngresoSchema>;

import { z } from 'zod';

const fotoSchema = z.string().max(2_700_000).refine(value => {
  const match = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  return !!match && Buffer.from(match[1], 'base64').length <= 2_000_000;
}, 'Cada foto debe ser PNG, JPG, WebP o GIF y pesar como máximo 2 MB.');

export const patioIngresoSchema = z.object({
  codigoLote: z.string().trim().min(1).max(50),
  idCerveza: z.number().int().positive(),
  envase: z.enum(['Lata', 'Barril']),
  cantidad: z.number().int().min(1).max(60),
  numeroPallets: z.number().int().min(1).max(999),
  fechaEnvasado: z.iso.datetime(),
  notaCalidad: z.string().trim().max(2000),
  fotos: z.array(fotoSchema).max(5),
}).strict();

export type PatioIngresoInput = z.infer<typeof patioIngresoSchema>;

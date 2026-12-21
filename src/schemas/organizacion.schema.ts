import { z } from 'zod';

const codigoUbicacion = z
  .string()
  .trim()
  .toUpperCase()
  .refine(
    v => v === 'PATIO' || /^[A-D][1-6]$/.test(v),
    'La ubicación debe ser PATIO o una posición válida de cámara (A1–D6).',
  );

export const ejecutarPasoOrganizacionSchema = z.object({
  organizacionId: z.string().trim().min(3).max(80),
  pasoNumero: z.number().int().min(1),
  totalPasos: z.number().int().min(1),
  palletId: z.number().int().positive(),
  origen: codigoUbicacion,
  destino: codigoUbicacion,
  nivelDestino: z.number().int().min(1).max(4).nullable().optional(),
  firmaEstado: z.string().trim().min(8).max(128),
}).refine(data => data.origen !== data.destino, {
  message: 'El origen y el destino del paso no pueden ser iguales.',
  path: ['destino'],
});

export type EjecutarPasoOrganizacionInput = z.infer<typeof ejecutarPasoOrganizacionSchema>;

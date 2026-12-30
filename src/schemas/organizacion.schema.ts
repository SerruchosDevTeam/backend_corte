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
  manual: z.boolean().optional(),
  destinoSugerido: codigoUbicacion.optional(),
  excepcionFifo: z.boolean().optional(),
  lotesBloqueados: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
}).refine(data => data.origen !== data.destino, {
  message: 'El origen y el destino del paso no pueden ser iguales.',
  path: ['destino'],
});

export type EjecutarPasoOrganizacionInput = z.infer<typeof ejecutarPasoOrganizacionSchema>;

export const deshacerPasoOrganizacionSchema = z.object({
  organizacionId: z.string().trim().min(3).max(80),
  pasoNumero: z.number().int().min(1),
  totalPasos: z.number().int().min(1),
  palletId: z.number().int().positive(),
  origenOriginal: codigoUbicacion,
  nivelOrigenOriginal: z.number().int().min(1).max(4).nullable().optional(),
  destinoActual: codigoUbicacion,
  nivelDestinoActual: z.number().int().min(1).max(4).nullable().optional(),
  firmaEstado: z.string().trim().min(8).max(128),
}).refine(data => data.origenOriginal !== data.destinoActual, {
  message: 'El origen original y el destino actual del paso no pueden ser iguales.',
  path: ['destinoActual'],
});

export type DeshacerPasoOrganizacionInput = z.infer<typeof deshacerPasoOrganizacionSchema>;

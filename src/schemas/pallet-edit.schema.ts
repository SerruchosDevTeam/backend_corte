import { z } from 'zod';

export const palletEditSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  revisionLote: z.string().regex(/^[a-f0-9]{64}$/),
  alcance: z.enum(['pallet', 'lote']),
  idCerveza: z.number().int().positive(),
  idEnvase: z.number().int().positive(),
  cantidad: z.number().int().min(1).max(60),
  fechaEnvasado: z.iso.date(),
  notas: z.array(z.object({
    idNota: z.number().int().positive(),
    idPallet: z.number().int().positive(),
    contenidoOriginal: z.string(),
    contenido: z.string().trim().min(1).max(2000),
  }).strict()).default([]),
}).strict().superRefine((data, ctx) => {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
  if (data.fechaEnvasado > hoy) {
    ctx.addIssue({ code: 'custom', message: 'La fecha de envase no puede ser futura.' });
  }
});

import { z } from 'zod';

export const palletEditSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  revisionLote: z.string().regex(/^[a-f0-9]{64}$/),
  alcance: z.enum(['pallet', 'lote']),
  idCerveza: z.number().int().positive(),
  idEnvase: z.number().int().positive(),
  // editPallet responde con issues[0].message, así que estos textos llegan tal cual a la pantalla.
  // El máximo depende del envase y lo valida el servicio (cantidadMaxima); aquí solo el mínimo.
  cantidad: z.number('La cantidad debe ser un número entero de 1 en adelante.')
    .int('La cantidad debe ser un número entero de 1 en adelante.')
    .min(1, 'La cantidad debe ser un número entero de 1 en adelante.'),
  fechaEnvasado: z.iso.date('La fecha de envase no es válida.'),
  nota: z.string('La nota no es válida.').trim().max(1000, 'La nota puede tener hasta 1000 caracteres.').default(''),
  notas: z.array(z.object({
    idNota: z.number().int().positive(), idPallet: z.number().int().positive(),
    contenidoOriginal: z.string().max(2000), contenido: z.string().trim().min(1, 'La nota no puede quedar vacía.').max(1000, 'La nota puede tener hasta 1000 caracteres.'),
  }).strict()).default([]),
}).strict().superRefine((data, ctx) => {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
  if (data.fechaEnvasado > hoy) {
    ctx.addIssue({ code: 'custom', message: 'La fecha de envase no puede ser futura.' });
  }
});

import { z } from 'zod';

// Extraer la parte del año evita literales como el apóstrofo de «’26» en algunas versiones de Intl.
const anioLote = () => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/Santiago' })
  .formatToParts(new Date()).find(part => part.type === 'year')!.value.slice(-2);

export const patioIngresoSchema = z.object({
  codigoLote: z.string().refine(value => {
    const prefijo = `${anioLote()}-`;
    const sufijo = value.startsWith(prefijo) ? value.slice(prefijo.length) : '';
    return /^[0-9]{3}$/.test(sufijo) && Number(sufijo) >= 1;
  }, 'El ID de lote debe tener el formato AA-001 a AA-999 del año actual.'),
  idCerveza: z.number().int().positive(),
  envase: z.enum(['Lata', 'Barril']),
  cantidad: z.number().int().min(1).max(60),
  numeroPallets: z.number().int().min(1).max(999),
  fechaEnvasado: z.iso.datetime(),
  notaCalidad: z.string().trim().max(2000),
}).strict();

export type PatioIngresoInput = z.infer<typeof patioIngresoSchema>;

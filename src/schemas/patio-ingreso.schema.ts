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
  idEnvase: z.number('El envase es obligatorio.').int().positive('El envase es obligatorio.'),
  // El máximo depende del envase y se valida en el servicio contra la BD (CA-03).
  cantidad: z.number('La cantidad debe ser un número entero.').int('La cantidad debe ser un número entero.').min(1, 'La cantidad debe ser al menos 1.'),
  numeroPallets: z.number('El número de pallets debe ser un número entero.').int('El número de pallets debe ser un número entero.')
    .min(1, 'El número de pallets debe estar entre 1 y 999.').max(999, 'El número de pallets debe estar entre 1 y 999.'),
  fechaEnvasado: z.iso.datetime(),
  notaCalidad: z.string().trim().max(1000, 'La nota de calidad puede tener hasta 1000 caracteres.'),
}).strict();

export type PatioIngresoInput = z.infer<typeof patioIngresoSchema>;

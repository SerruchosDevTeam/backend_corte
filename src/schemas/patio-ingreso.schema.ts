import { z } from 'zod';

// Extraer la parte del año evita literales como el apóstrofo de «’26» en algunas versiones de Intl.
const anioLote = () => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/Santiago' })
  .formatToParts(new Date()).find(part => part.type === 'year')!.value.slice(-2);

export const patioIngresoSchema = z.object({
  // El año es libre hasta el actual: un lote envasado en diciembre puede ingresarse en enero.
  codigoLote: z.string().refine(value => {
    const partes = /^([0-9]{2})-([0-9]{3})$/.exec(value);
    return !!partes && Number(partes[1]) <= Number(anioLote()) && Number(partes[2]) >= 1;
  }, 'El ID de lote debe tener el formato AA-001 a AA-999, con un año que no sea futuro.'),
  idCerveza: z.number().int().positive(),
  idEnvase: z.number('El envase es obligatorio.').int().positive('El envase es obligatorio.'),
  // El máximo depende del envase y se valida en el servicio contra la BD (CA-03).
  cantidad: z.number('La cantidad debe ser un número entero.').int('La cantidad debe ser un número entero.').min(1, 'La cantidad debe ser al menos 1.'),
  numeroPallets: z.number('El número de pallets debe ser un número entero.').int('El número de pallets debe ser un número entero.')
    .min(1, 'El número de pallets debe estar entre 1 y 999.').max(999, 'El número de pallets debe estar entre 1 y 999.'),
  fechaEnvasado: z.iso.datetime('La fecha de envasado no es válida.').refine(
    // Vale un instante ya pasado o un día que no supera el de hoy en Chile (el formulario envía el mediodía UTC del día elegido).
    value => Date.parse(value) <= Date.now() || value.slice(0, 10) <= new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date()),
    'La fecha de envasado no puede ser futura.'),
  notaCalidad: z.string().trim().max(1000, 'La nota de calidad puede tener hasta 1000 caracteres.'),
}).strict();

export type PatioIngresoInput = z.infer<typeof patioIngresoSchema>;

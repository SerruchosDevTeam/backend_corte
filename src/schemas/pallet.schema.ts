import { z } from 'zod';

/** Código de lote AA-NNN: año de producción y número de cocción (DPO-007). */
export const FORMATO_LOTE = /^\d{2}-\d{3}$/;

/** Fecha de hoy en Chile como YYYY-MM-DD, para comparar fechas sin hora. */
export const hoyEnChile = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());

const esFechaReal = (texto: string) => {
  const [y, m, d] = texto.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === texto;
};

const POSICION_INVALIDA = 'La posición seleccionada no existe';
const coordenada = (min: number, max: number) =>
  z.number({ message: POSICION_INVALIDA }).int({ message: POSICION_INVALIDA }).min(min, { message: POSICION_INVALIDA }).max(max, { message: POSICION_INVALIDA });
/** Celda de la cámara y, opcionalmente, el nivel que vio el usuario. */
const posicionCamara = z.object({ row: coordenada(0, 3), col: coordenada(0, 5), nivel: coordenada(1, 4).optional() }, { message: POSICION_INVALIDA }).strict();

// El tope real depende del envase y se valida en el servicio (DPO-009).
const CANTIDAD_INVALIDA = 'La cantidad debe ser un número entero mayor que 0.';
const cantidad = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)], { message: CANTIDAD_INVALIDA })
  .pipe(z.number().int({ message: CANTIDAD_INVALIDA }).min(1, { message: CANTIDAD_INVALIDA }).max(1000, { message: 'La cantidad no puede superar 1000 unidades.' }));

export const crearPalletSchema = z.object({
  cantidadCajas: cantidad,
  codigoLoteNuevo: z.string().trim().regex(FORMATO_LOTE, { message: 'El código de lote debe tener el formato AA-NNN (por ejemplo, 26-001).' }),
  // Solo importa el día: se guarda como fecha sin hora y no puede ser futura.
  fechaProducida: z.string().transform(valor => valor.slice(0, 10))
    .refine(valor => /^\d{4}-\d{2}-\d{2}$/.test(valor) && esFechaReal(valor), { message: 'Ingrese una fecha de envasado válida.' })
    .refine(valor => valor <= hoyEnChile(), { message: 'La fecha de envasado no puede ser futura.' }),
  estilo: z.string().trim().min(1, { message: 'Seleccione un estilo.' }),
  envase: z.string().trim().min(1, { message: 'Seleccione un tipo de envase.' }),
  nota: z.string().trim().max(2000, { message: 'La nota de calidad admite hasta 2000 caracteres.' }).optional(),
  // Con posición entra directo a la cámara; sin ella queda en el patio para ubicarlo después.
  posicion: posicionCamara.optional(),
}).strict();

export type CrearPalletInput = z.infer<typeof crearPalletSchema>;

/** Ubicar en la cámara un pallet del patio (RF-ING-07): celda y, opcionalmente, el nivel que vio el usuario. */
export const ubicarPalletSchema = z.object({ posicion: posicionCamara }).strict();

export type UbicarPalletInput = z.infer<typeof ubicarPalletSchema>;

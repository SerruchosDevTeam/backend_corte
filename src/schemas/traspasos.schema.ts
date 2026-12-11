import { z } from 'zod';

const positiveInt = z.number().int().positive('Debe ser un entero mayor que cero.');

export const posicionCamaraSchema = z.object({
  row: z.number().int().min(0).max(3),
  col: z.number().int().min(0).max(5),
  nivel: z.number().int().min(1).max(4).default(1),
});

export const patioACamaraSchema = z.object({
  items: z
    .array(
      z.object({
        idPallet: positiveInt,
        posicion: posicionCamaraSchema,
      }),
    )
    .min(1, 'Selecciona al menos un pallet para traspasar.')
    .refine(items => new Set(items.map(i => i.idPallet)).size === items.length, {
      message: 'No se puede incluir el mismo pallet más de una vez.',
    }),
});

export const camaraAPatioSchema = z.object({
  palletIds: z
    .array(positiveInt)
    .min(1, 'Selecciona al menos un pallet para traspasar a Patio.')
    .refine(ids => new Set(ids).size === ids.length, {
      message: 'No se puede repetir un pallet en el traspaso.',
    }),
});

export const haciaBodega2Schema = z.object({
  origen: z.enum(['PATIO', 'CAMARA_FRIO_1']),
  palletIds: z
    .array(positiveInt)
    .min(1, 'Selecciona al menos un pallet de cajas de latas para traspasar a Bodega 2.')
    .refine(ids => new Set(ids).size === ids.length, {
      message: 'No se puede repetir un pallet en el traspaso.',
    }),
});

export const desdeBodega2Schema = z.object({
  destino: z.enum(['PATIO', 'CAMARA_FRIO_1']),
  items: z
    .array(
      z.object({
        idLote: positiveInt,
        cantidadCajas: positiveInt,
      }),
    )
    .min(1, 'Indica al menos un lote y la cantidad de cajas a traspasar.')
    .refine(items => new Set(items.map(i => i.idLote)).size === items.length, {
      message: 'Cada lote debe aparecer una sola vez en la solicitud.',
    }),
  posiciones: z.array(posicionCamaraSchema).optional(),
});

export type PatioACamaraInput = z.infer<typeof patioACamaraSchema>;
export type CamaraAPatioInput = z.infer<typeof camaraAPatioSchema>;
export type HaciaBodega2Input = z.infer<typeof haciaBodega2Schema>;
export type DesdeBodega2Input = z.infer<typeof desdeBodega2Schema>;

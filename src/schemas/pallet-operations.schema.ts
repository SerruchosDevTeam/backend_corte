import { z } from 'zod';

export const palletIdSchema = z.number().int().positive().max(2147483647);
const posicion = z.object({ row: z.number().int().min(0).max(3), col: z.number().int().min(0).max(5), nivel: z.number().int().min(1).max(4).default(1) }).strict();
const move = z.object({ id: palletIdSchema, posicion }).strict();
const excepcionFifo = z.object({
  idPallet: palletIdSchema,
  lote: z.string().trim().min(1).max(64),
  destino: z.string().trim().min(1).max(64),
  fechaVencimiento: z.string().trim().max(32).optional(),
  palletsBloqueados: z.array(z.object({
    idPallet: palletIdSchema,
    lote: z.string().trim().min(1).max(64),
    fechaVencimiento: z.string().trim().max(32).optional(),
  }).strict()).min(1).max(20),
}).strict();
export const reorganizarSchema = z.object({
  movimientos: z.array(move).min(1).max(200).refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
  esperado: z.array(move).max(200).refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
  excepcionesFifo: z.array(excepcionFifo).max(200).optional(),
}).strict();
export const notaCalidadSchema = z.object({ nota: z.string().trim().min(1).max(1000) }).strict();
export const updatePalletSchema = z.object({ posicion, nota: z.string().trim().max(2000).optional() }).strict();

export const dispatchManySchema = z.object({ ids: z.array(palletIdSchema).min(1).max(200).refine(ids => new Set(ids).size === ids.length), destino: z.string().trim().min(1).max(150) }).strict();
export const dispatchSchema = z.object({ destino: z.string().trim().min(1).max(150), cantidad: z.number().int().positive().max(2147483647).optional() }).strict();

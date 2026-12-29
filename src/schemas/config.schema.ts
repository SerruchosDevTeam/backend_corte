import { z } from 'zod';

const name = z.string().trim().min(1, 'Ingrese un nombre.').max(100, 'El nombre admite hasta 100 caracteres.');
const positiveInteger = z.number().int().min(1).max(2147483647);
export const envaseSchema = z.object({
  nombreEnvase: name,
  cantidadMaxima: z.number('Ingrese la cantidad máxima por pallet.').int('La cantidad máxima debe ser un número entero.').min(1, 'La cantidad máxima debe ser al menos 1.').max(9999, 'La cantidad máxima admite hasta 9999.'),
  activo: z.boolean(),
}).strict();
export const cervezaSchema = z.object({ nombreCerveza: name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(value => value.toLowerCase()).optional(), vidaUtil: positiveInteger, horasMaxFueraACamara: positiveInteger, activo: z.boolean() }).strict();

export const alertSchema = z.object({
  nombre: name,
  tipo: z.enum(['STOCK_MINIMO', 'STOCK_MAXIMO', 'VENCIMIENTO', 'ORDEN']),
  valor: z.number().int().min(0).max(2147483647).nullable(),
  orden: z.enum(['FEFO', 'FIFO']),
  idCerveza: positiveInteger.nullable().optional(),
  idEnvase: positiveInteger.nullable().optional(),
  activo: z.boolean(),
}).strict().refine(data => data.tipo === 'ORDEN' || data.valor !== null, { message: 'Ingrese el umbral de la alerta.' })
  .refine(data => JSON.stringify(data).length <= 255, { message: 'El nombre de la alerta es demasiado largo para guardarlo.' });

export const cargoCreateSchema = z.object({
  nombreTipo: name,
  permisosIds: z.array(positiveInteger).max(50).default([]),
}).strict();

export const cargoPermisosUpdateSchema = z.object({
  nombreTipo: name.optional(),
  permisosIds: z.array(positiveInteger).max(50),
}).strict();

export type EnvaseInput = z.infer<typeof envaseSchema>;
export type CervezaInput = z.infer<typeof cervezaSchema>;
export type AlertaInput = z.infer<typeof alertSchema>;
export type CargoCreateInput = z.infer<typeof cargoCreateSchema>;
export type CargoPermisosUpdateInput = z.infer<typeof cargoPermisosUpdateSchema>;

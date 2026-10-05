import { z } from 'zod';

const name = z.string().trim().min(1, 'Ingrese un nombre.').max(100, 'El nombre admite hasta 100 caracteres.');
const positiveInteger = z.number().int().min(1).max(2147483647);
// Cantidad máxima de unidades por pallet de cada envase (DPO-009).
const cantidadMaxima = z.number().int().min(1).max(1000);
export const envaseSchema = z.object({ nombreEnvase: name, cantidadMaxima: cantidadMaxima.optional(), activo: z.boolean() }).strict();
export const cervezaSchema = z.object({ nombreCerveza: name, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(value => value.toLowerCase()).optional(), vidaUtil: positiveInteger, horasMaxFueraACamara: positiveInteger, activo: z.boolean() }).strict();

export const alertSchema = z.object({
  nombre: name,
  tipo: z.enum(['STOCK_MINIMO', 'STOCK_MAXIMO', 'VENCIMIENTO', 'ORDEN']),
  valor: z.number().int().min(0).max(2147483647).nullable(),
  orden: z.enum(['FEFO', 'FIFO']),
  activo: z.boolean(),
}).strict().refine(data => data.tipo === 'ORDEN' || data.valor !== null, { message: 'Ingrese el umbral de la alerta.' })
  .refine(data => JSON.stringify(data).length <= 255, { message: 'El nombre de la alerta es demasiado largo para guardarlo.' });

const dias = (etiqueta: string) => z.number({ message: `${etiqueta}: ingrese un número entero de días.` })
  .int({ message: `${etiqueta}: ingrese un número entero de días.` }).min(0, { message: `${etiqueta}: mínimo 0 días.` }).max(3650, { message: `${etiqueta}: máximo 3650 días.` });

const horas = (etiqueta: string) => z.number({ message: `${etiqueta}: ingrese un número entero de horas.` })
  .int({ message: `${etiqueta}: ingrese un número entero de horas.` }).min(0, { message: `${etiqueta}: mínimo 0 horas.` }).max(720, { message: `${etiqueta}: máximo 720 horas.` });

/** Umbrales y capacidades de la cámara que leen el ingreso, la reorganización y las alertas (DPO-010). */
export const parametrosSchema = z.object({
  vencimientoCriticoDias: dias('Vencimiento crítico'),
  vencimientoPreventivoDias: dias('Vencimiento preventivo'),
  fueraDeFrioCriticoHoras: horas('Fuera de frío crítico'),
  fueraDeFrioPreventivoHoras: horas('Fuera de frío preventivo'),
  maxNivelesTorre: z.number().int().min(1, { message: 'Los niveles por torre van de 1 a 4.' }).max(4, { message: 'Los niveles por torre van de 1 a 4.' }),
  capacidadCamara: z.number().int().min(1, { message: 'La capacidad de la cámara va de 1 a 1000 pallets.' }).max(1000, { message: 'La capacidad de la cámara va de 1 a 1000 pallets.' }),
}).strict().refine(data => data.vencimientoCriticoDias < data.vencimientoPreventivoDias, {
  message: 'El umbral crítico de vencimiento debe ser menor que el preventivo.',
}).refine(data => data.fueraDeFrioCriticoHoras < data.fueraDeFrioPreventivoHoras, {
  message: 'El umbral crítico fuera de frío debe ser menor que el preventivo.',
});

export type ParametrosInput = z.infer<typeof parametrosSchema>;
export type EnvaseInput = z.infer<typeof envaseSchema>;
export type CervezaInput = z.infer<typeof cervezaSchema>;
export type AlertaInput = z.infer<typeof alertSchema>;

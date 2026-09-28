import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { sendError, sendSuccess } from '../lib/apiResponse';
import { requireAuth } from '../middlewares/auth.middleware';
import { isPlantChief } from '../lib/user-state';
import { randomUUID } from 'node:crypto';

const router = Router();
router.use(requireAuth);
router.use(async (req, res, next) => {
  try {
    const actor = await prisma.usuario.findUnique({ where: { idUsuario: req.user!.idUsuario }, include: { tipoUsuario: true } });
    if (!actor?.estado || !isPlantChief(actor.tipoUsuario.nombreTipo)) return sendError(res, 'Solo el jefe de planta puede administrar la configuración.', 403);
    next();
  } catch { return sendError(res, 'No se pudo verificar el acceso.', 500); }
});

function failure(res: Response, error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return sendError(res, 'Ya existe un registro con ese nombre.', 409);
    if (error.code === 'P2025') return sendError(res, 'El registro ya no existe. Actualice la página.', 404);
  }
  return sendError(res, 'No se pudo guardar la configuración.', 500);
}

const name = z.string().trim().min(1, 'Ingrese un nombre.').max(100, 'El nombre admite hasta 100 caracteres.');
const positiveInteger = z.number().int().min(1).max(2147483647);
const envaseSchema = z.object({ nombreEnvase: name, activo: z.boolean() }).strict();
const cervezaSchema = z.object({ nombreCerveza: name, vidaUtil: positiveInteger, horasMaxFueraACamara: positiveInteger, activo: z.boolean() }).strict();

router.get('/envases', async (_req, res) => {
  try { return sendSuccess(res, await prisma.tipoEnvase.findMany({ orderBy: { nombreEnvase: 'asc' } })); }
  catch { return sendError(res, 'No se pudieron cargar los envases.', 500); }
});
router.get('/cervezas', async (_req, res) => {
  try { return sendSuccess(res, await prisma.tipoCerveza.findMany({ orderBy: { nombreCerveza: 'asc' } })); }
  catch { return sendError(res, 'No se pudieron cargar las cervezas.', 500); }
});

for (const resource of ['envases', 'cervezas'] as const) {
  for (const method of ['post', 'put'] as const) {
    router[method](`/${resource}${method === 'put' ? '/:id' : ''}`, async (req, res) => {
      const id = Number('id' in req.params ? req.params.id : undefined);
      if (method === 'put' && (!Number.isSafeInteger(id) || id < 1)) return sendError(res, 'Identificador inválido.', 400);
      try {
        if (resource === 'envases') {
          const parsed = envaseSchema.safeParse(req.body);
          if (!parsed.success) return sendError(res, 'Ingrese un nombre de envase válido (hasta 100 caracteres) y su estado.', 400);
          const result = method === 'post'
            ? await prisma.tipoEnvase.create({ data: parsed.data })
            : await prisma.tipoEnvase.update({ where: { idEnvase: id }, data: parsed.data });
          return sendSuccess(res, result, method === 'post' ? 201 : 200);
        }
        const parsed = cervezaSchema.safeParse(req.body);
        if (!parsed.success) return sendError(res, 'Ingrese un nombre válido, vida útil y horas fuera de cámara como enteros positivos.', 400);
        const result = method === 'post'
          ? await prisma.tipoCerveza.create({ data: parsed.data })
          : await prisma.tipoCerveza.update({ where: { idCerveza: id }, data: parsed.data });
        return sendSuccess(res, result, method === 'post' ? 201 : 200);
      } catch (error) { return failure(res, error); }
    });
  }
}

// Catálogo de reglas: se guarda en Parametro sin alterar parámetros operativos existentes.
// Su evaluación automática por el motor de alertas queda fuera de este catálogo.
const alertSchema = z.object({
  nombre: name,
  tipo: z.enum(['STOCK_MINIMO', 'STOCK_MAXIMO', 'VENCIMIENTO', 'ORDEN']),
  valor: z.number().int().min(0).max(2147483647).nullable(),
  orden: z.enum(['FEFO', 'FIFO']),
  activo: z.boolean(),
}).strict().refine(data => data.tipo === 'ORDEN' || data.valor !== null, { message: 'Ingrese el umbral de la alerta.' })
  .refine(data => JSON.stringify(data).length <= 255, { message: 'El nombre de la alerta es demasiado largo para guardarlo.' });
const prefix = 'CONFIG_ALERTA_';
const defaults = [
  { clave: `${prefix}STOCK_MINIMO`, nombre: 'Stock mínimo', tipo: 'STOCK_MINIMO', valor: null, orden: 'FEFO', activo: false },
  { clave: `${prefix}STOCK_MAXIMO`, nombre: 'Stock máximo', tipo: 'STOCK_MAXIMO', valor: null, orden: 'FEFO', activo: false },
  { clave: `${prefix}VENCIMIENTO`, nombre: 'Vencimiento', tipo: 'VENCIMIENTO', valor: null, orden: 'FEFO', activo: false },
  { clave: `${prefix}ORDEN`, nombre: 'FEFO / Orden', tipo: 'ORDEN', valor: null, orden: 'FEFO', activo: false },
];
router.get('/alertas', async (_req, res) => {
  try {
    const rows = await prisma.parametro.findMany({ where: { clave: { startsWith: prefix } }, orderBy: { clave: 'asc' } });
    const stored = rows.map(row => ({ ...alertSchema.parse(JSON.parse(row.valor)), clave: row.clave }));
    return sendSuccess(res, [...defaults.filter(row => !stored.some(item => item.clave === row.clave)), ...stored]);
  } catch { return sendError(res, 'No se pudieron cargar los tipos de alerta.', 500); }
});
for (const method of ['post', 'put'] as const) {
  router[method](`/alertas${method === 'put' ? '/:clave' : ''}`, async (req, res) => {
    const parsed = alertSchema.safeParse(req.body);
    if (!parsed.success) return sendError(res, 'Revise el nombre, tipo y umbral (número entero mayor o igual a cero).', 400);
    const clave = method === 'post' ? `${prefix}${randomUUID()}` : String('clave' in req.params ? req.params.clave : '');
    if (!clave.startsWith(prefix) || clave.length > 100) return sendError(res, 'Identificador de alerta inválido.', 400);
    try {
      const data = { tipoDato: 'json', valor: JSON.stringify(parsed.data), fechaActualizacion: new Date() };
      if (method === 'put' && !defaults.some(row => row.clave === clave)) {
        await prisma.parametro.update({ where: { clave }, data });
      } else {
        await prisma.parametro.upsert({ where: { clave }, create: { clave, ...data }, update: data });
      }
      return sendSuccess(res, { clave, ...parsed.data }, method === 'post' ? 201 : 200);
    } catch (error) { return failure(res, error); }
  });
}
export default router;

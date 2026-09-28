import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import router from '../src/routes/config';

// Aísla las escrituras: verifica contratos de los controladores sin modificar datos reales.
test('configuración: catálogos, validación, errores y acceso', async () => {
  const envases = { findMany: prisma.tipoEnvase.findMany, create: prisma.tipoEnvase.create, update: prisma.tipoEnvase.update };
  const cervezas = { findMany: prisma.tipoCerveza.findMany, create: prisma.tipoCerveza.create, update: prisma.tipoCerveza.update };
  const parametros = { findMany: prisma.parametro.findMany, upsert: prisma.parametro.upsert, update: prisma.parametro.update };
  const findUser = prisma.usuario.findUnique;
  const response = () => ({ code: 200, body: null as any, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } });
  const call = async (method: string, path: string, body?: unknown, params = {}) => {
    const route = (router as any).stack.find((layer: any) => layer.route?.path === path && layer.route.methods[method]);
    const res = response();
    await route.route.stack[0].handle({ body, params }, res);
    return res;
  };
  let writes = 0;
  try {
    prisma.tipoEnvase.findMany = (async () => [{ idEnvase: 8, nombreEnvase: 'Botella', activo: false }]) as any;
    prisma.tipoEnvase.create = prisma.tipoEnvase.update = (async ({ data }: any) => { writes++; return { idEnvase: 8, ...data }; }) as any;
    prisma.tipoCerveza.findMany = (async () => []) as any;
    prisma.tipoCerveza.create = prisma.tipoCerveza.update = (async ({ data }: any) => { writes++; return { idCerveza: 9, ...data }; }) as any;
    assert.equal((await call('get', '/envases')).body.data[0].activo, false);
    let result = await call('post', '/envases', { nombreEnvase: ' Botella ', activo: true });
    assert.equal(result.code, 201); assert.equal(result.body.data.nombreEnvase, 'Botella');
    result = await call('put', '/envases/:id', { nombreEnvase: 'Botella 330', activo: false }, { id: '8' });
    assert.equal(result.body.data.activo, false);
    const cerveza = { nombreCerveza: 'Porter', vidaUtil: 180, horasMaxFueraACamara: 48, activo: true };
    assert.equal((await call('post', '/cervezas', cerveza)).code, 201);
    result = await call('put', '/cervezas/:id', { ...cerveza, vidaUtil: 90 }, { id: '9' });
    assert.equal(result.body.data.vidaUtil, 90);
    const before = writes;
    for (const vidaUtil of [0, -1, 1.5, '180', 2147483648]) assert.equal((await call('post', '/cervezas', { ...cerveza, vidaUtil })).code, 400);
    assert.equal((await call('post', '/envases', { nombreEnvase: ' ', activo: true })).code, 400);
    assert.equal((await call('put', '/envases/:id', { nombreEnvase: 'Botella', activo: true }, { id: '-1' })).code, 400);
    assert.equal(writes, before);
    prisma.tipoEnvase.create = (async () => { throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '5.22.0' }); }) as any;
    assert.equal((await call('post', '/envases', { nombreEnvase: 'Botella', activo: true })).code, 409);
    prisma.tipoEnvase.update = (async () => { throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: '5.22.0' }); }) as any;
    assert.equal((await call('put', '/envases/:id', { nombreEnvase: 'Botella', activo: true }, { id: '8' })).code, 404);
    prisma.parametro.findMany = (async () => []) as any;
    assert.equal((await call('get', '/alertas')).body.data.length, 4);
    let stored: any;
    prisma.parametro.upsert = (async ({ create }: any) => { stored = create; return create; }) as any;
    const alerta = { nombre: 'Stock mínimo', tipo: 'STOCK_MINIMO', valor: 10, orden: 'FEFO', activo: true };
    assert.equal((await call('put', '/alertas/:clave', alerta, { clave: 'CONFIG_ALERTA_STOCK_MINIMO' })).code, 200);
    prisma.parametro.findMany = (async () => [stored]) as any;
    result = await call('get', '/alertas');
    assert.equal(result.body.data.length, 4);
    assert.equal(result.body.data.find((row: any) => row.clave === stored.clave).valor, 10);
    assert.equal((await call('post', '/alertas', { ...alerta, valor: null })).code, 400);
    assert.equal((await call('put', '/alertas/:clave', alerta, { clave: 'ALERTA_CRITICA_HORAS' })).code, 400);
    assert.equal((await call('post', '/alertas', { ...alerta, tipo: 'ORDEN', valor: null, orden: 'FIFO' })).code, 201);
    const auth = (router as any).stack[0].handle;
    const unauthorized = response(); auth({ headers: {} }, unauthorized, () => assert.fail('No debe continuar sin token'));
    assert.equal(unauthorized.code, 401);
    const guard = (router as any).stack[1].handle;
    for (const [estado, nombreTipo, allowed] of [[true, 'Jefe de planta', true], [false, 'Jefe de planta', false], [true, 'Ayudante', false]] as const) {
      prisma.usuario.findUnique = (async () => ({ estado, tipoUsuario: { nombreTipo } })) as any;
      const res = response(); let next = false;
      await guard({ user: { idUsuario: 1 } }, res, () => { next = true; });
      assert.equal(next, allowed); if (!allowed) assert.equal(res.code, 403);
    }
  } finally {
    Object.assign(prisma.tipoEnvase, envases); Object.assign(prisma.tipoCerveza, cervezas); Object.assign(prisma.parametro, parametros);
    prisma.usuario.findUnique = findUser;
    await prisma.$disconnect();
  }
});

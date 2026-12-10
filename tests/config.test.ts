import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import router from '../src/routes/config';
import { requireConfigAdmin } from '../src/middlewares/authorization.middleware';

// Aísla las escrituras: verifica contratos de los controladores sin modificar datos reales.
test('configuración: catálogos, validación, errores y acceso', async () => {
  const envases = { findMany: prisma.tipoEnvase.findMany, create: prisma.tipoEnvase.create, update: prisma.tipoEnvase.update };
  const cervezas = { findMany: prisma.tipoCerveza.findMany, create: prisma.tipoCerveza.create, update: prisma.tipoCerveza.update };
  const parametros = { findMany: prisma.parametro.findMany, upsert: prisma.parametro.upsert, update: prisma.parametro.update };
  const transaction = prisma.$transaction;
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
    const colors = new Map<string, any>();
    prisma.parametro.findMany = (async ({ where }: any) => Array.from(colors.values()).filter(row => where?.clave?.startsWith ? row.clave.startsWith(where.clave.startsWith) : row.clave === where?.clave)) as any;
    prisma.$transaction = (async (callback: any) => callback({ tipoCerveza: prisma.tipoCerveza, parametro: {
      findUnique: async ({ where }: any) => colors.get(where.clave) ?? null,
      upsert: async ({ where, create, update }: any) => { const row = colors.has(where.clave) ? { ...colors.get(where.clave), ...update } : create; colors.set(where.clave, row); return row; },
    } })) as any;
    assert.equal((await call('get', '/envases')).body.data[0].activo, false);
    let result = await call('post', '/envases', { nombreEnvase: ' Botella ', cantidadMaxima: 24, activo: true });
    assert.equal(result.code, 201); assert.equal(result.body.data.nombreEnvase, 'Botella');
    result = await call('put', '/envases/:id', { nombreEnvase: 'Botella 330', cantidadMaxima: 24, activo: false }, { id: '8' });
    assert.equal(result.body.data.activo, false);
    const cerveza = { nombreCerveza: 'Porter', vidaUtil: 180, horasMaxFueraACamara: 48, activo: true };
    assert.equal((await call('post', '/cervezas', cerveza)).code, 201);
    result = await call('put', '/cervezas/:id', { ...cerveza, vidaUtil: 90 }, { id: '9' });
    assert.equal(result.body.data.vidaUtil, 90);
    result = await call('post', '/cervezas', { ...cerveza, color: '#FB7185', activo: false });
    assert.equal(result.body.data.color, '#fb7185'); assert.equal(result.body.data.activo, true);
    result = await call('put', '/cervezas/:id', { ...cerveza, nombreCerveza: 'Porter renombrada', activo: false }, { id: '9' });
    assert.equal(result.body.data.color, '#fb7185'); assert.equal(result.body.data.activo, false);
    prisma.tipoCerveza.findMany = (async () => [{ idCerveza: 9, nombreCerveza: 'Porter renombrada' }, { idCerveza: 10, nombreCerveza: 'Ambar' }, { idCerveza: 11, nombreCerveza: 'Lager' }, { idCerveza: 12, nombreCerveza: 'IPA' }, { idCerveza: 13, nombreCerveza: 'Stout' }]) as any;
    const palette = (await call('get', '/colores-cervezas')).body.data;
    assert.deepEqual(palette.map((row: any) => row.color), ['#fb7185', '#fbbf24', '#60a5fa', '#4ade80', '#c084fc']);
    assert.ok(palette.every((row: any) => Object.keys(row).length === 2));
    let activeQuery: any;
    prisma.tipoCerveza.findMany = (async (args: any) => {
      activeQuery = args;
      const rows = [{ idCerveza: 1, nombreCerveza: 'Porter', activo: true }, { idCerveza: 2, nombreCerveza: 'Lager', activo: false }];
      return args.where?.activo ? rows.filter(row => row.activo) : rows;
    }) as any;
    const active = await call('get', '/cervezas-activas');
    assert.deepEqual(activeQuery.where, { activo: true });
    assert.equal(active.body.data.length, 1); assert.equal(active.body.data[0].nombreCerveza, 'Porter');
    for (const color of ['red', '#fff', '#ffffff00', 'url(test)', null]) assert.equal((await call('post', '/cervezas', { ...cerveza, color })).code, 400);
    assert.equal((await call('post', '/envases', { nombreEnvase: 'Nuevo', cantidadMaxima: 30, activo: false })).body.data.activo, true);
    const beforeValidation = writes;
    for (const vidaUtil of [0, -1, 1.5, '180', 2147483648]) assert.equal((await call('post', '/cervezas', { ...cerveza, vidaUtil })).code, 400);
    assert.equal((await call('post', '/envases', { nombreEnvase: ' ', cantidadMaxima: 30, activo: true })).code, 400);
    // HU-09 CA-03: la cantidad máxima por envase es obligatoria y positiva.
    assert.equal((await call('post', '/envases', { nombreEnvase: 'Sin máximo', activo: true })).code, 400);
    assert.equal((await call('post', '/envases', { nombreEnvase: 'Cero', cantidadMaxima: 0, activo: true })).code, 400);
    assert.equal((await call('put', '/envases/:id', { nombreEnvase: 'Botella', cantidadMaxima: 30, activo: true }, { id: '-1' })).code, 400);
    assert.equal(writes, beforeValidation);
    prisma.tipoEnvase.create = (async () => { throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '5.22.0' }); }) as any;
    assert.equal((await call('post', '/envases', { nombreEnvase: 'Botella', cantidadMaxima: 30, activo: true })).code, 409);
    prisma.tipoEnvase.update = (async () => { throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: '5.22.0' }); }) as any;
    assert.equal((await call('put', '/envases/:id', { nombreEnvase: 'Botella', cantidadMaxima: 30, activo: true }, { id: '8' })).code, 404);
    prisma.parametro.findMany = (async () => []) as any;
    assert.equal((await call('get', '/alertas')).body.data.length, 0);
    let stored: any;
    prisma.parametro.upsert = (async ({ create }: any) => { stored = create; return create; }) as any;
    prisma.parametro.update = (async ({ where, data }: any) => { stored = { clave: where.clave, ...data }; return stored; }) as any;
    const alerta = { nombre: 'Stock mínimo', tipo: 'STOCK_MINIMO', valor: 10, orden: 'FEFO', activo: true };
    assert.equal((await call('put', '/alertas/:clave', alerta, { clave: 'CONFIG_ALERTA_STOCK_MINIMO' })).code, 200);
    prisma.parametro.findMany = (async () => [stored]) as any;
    result = await call('get', '/alertas');
    assert.equal(result.body.data.length, 1);
    assert.equal(result.body.data.find((row: any) => row.clave === stored.clave).valor, 10);
    assert.equal((await call('post', '/alertas', { ...alerta, valor: null })).code, 400);
    assert.equal((await call('put', '/alertas/:clave', alerta, { clave: 'ALERTA_CRITICA_HORAS' })).code, 400);
    assert.equal((await call('post', '/alertas', { ...alerta, tipo: 'ORDEN', valor: null, orden: 'FIFO' })).code, 201);
    assert.equal((await call('post', '/alertas', { ...alerta, activo: false })).body.data.activo, true);
    // El cambio de estado conserva los demás datos persistidos.
    for (const [resource, model, idField] of [['envases', prisma.tipoEnvase, 'idEnvase'], ['cervezas', prisma.tipoCerveza, 'idCerveza']] as const) {
      let payload: any;
      model.update = (async (args: any) => { payload = args; return { [idField]: 8, nombreCerveza: 'Lager', ...args.data }; }) as any;
      for (const activo of [false, true]) {
        result = await call('patch', `/${resource}/:id/estado`, { activo }, { id: '8' });
        assert.equal(result.code, 200);
        assert.deepEqual(payload, { where: { [idField]: 8 }, data: { activo } });
      }
      assert.equal((await call('patch', `/${resource}/:id/estado`, { activo: 'false' }, { id: '8' })).code, 400);
      assert.equal((await call('patch', `/${resource}/:id/estado`, { activo: false, nombre: 'otro' }, { id: '8' })).code, 400);
      assert.equal((await call('patch', `/${resource}/:id/estado`, { activo: false }, { id: '-1' })).code, 400);
    }
    const persisted = { ...alerta, nombre: 'Nombre actualizado en BD', valor: 25 };
    let updatedAlert: any;
    prisma.$transaction = (async (callback: any) => callback({ parametro: {
      findUnique: async () => ({ valor: JSON.stringify(persisted) }),
      update: async ({ data }: any) => { updatedAlert = JSON.parse(data.valor); },
    } })) as any;
    for (const activo of [false, true]) {
      result = await call('patch', '/alertas/:clave/estado', { activo }, { clave: 'CONFIG_ALERTA_STOCK_MINIMO' });
      assert.equal(result.code, 200);
      assert.deepEqual(updatedAlert, { ...persisted, activo });
    }
    assert.equal((await call('patch', '/alertas/:clave/estado', { activo: false }, { clave: 'OTRO_PARAMETRO' })).code, 400);
    prisma.$transaction = (async (callback: any) => callback({ parametro: { findUnique: async () => null } })) as any;
    assert.equal((await call('patch', '/alertas/:clave/estado', { activo: true }, { clave: 'CONFIG_ALERTA_INEXISTENTE' })).code, 404);
    const auth = (router as any).stack[0].handle;
    const unauthorized = response(); auth({ headers: {} }, unauthorized, () => assert.fail('No debe continuar sin token'));
    assert.equal(unauthorized.code, 401);
    const guard = (router as any).stack.find((layer: any) => layer.handle === requireConfigAdmin).handle;
    assert.ok((router as any).stack.findIndex((layer: any) => layer.route?.path === '/colores-cervezas') < (router as any).stack.findIndex((layer: any) => layer.handle === requireConfigAdmin));
    for (const [estado, nombreTipo, allowed] of [[true, 'Jefe de planta', true], [false, 'Jefe de planta', false], [true, 'Ayudante', false]] as const) {
      prisma.usuario.findUnique = (async () => ({ estado, tipoUsuario: { nombreTipo } })) as any;
      const res = response(); let next = false;
      await guard({ user: { idUsuario: 1 } }, res, () => { next = true; });
      assert.equal(next, allowed); if (!allowed) assert.equal(res.code, 403);
    }
  } finally {
    Object.assign(prisma.tipoEnvase, envases); Object.assign(prisma.tipoCerveza, cervezas); Object.assign(prisma.parametro, parametros);
    prisma.$transaction = transaction;
    prisma.usuario.findUnique = findUser;
    await prisma.$disconnect();
  }
});

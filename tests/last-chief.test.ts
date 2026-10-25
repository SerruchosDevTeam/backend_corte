import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import router from '../src/routes/usuarios';
import { changeUser } from '../src/services/user-state.service';

test('último jefe: desactivación y cambio de cargo protegidos', async () => {
  const original = prisma.$transaction;
  let count = 1;
  let writes = 0;
  const chief = { idUsuario: 1, estado: true, nombre: 'Jefe', apellidoPaterno: 'Prueba', apellidoMaterno: null, rut: '123456789', correo: 'jefe@example.com', telefono: null, tipoUsuario: { nombreTipo: 'Jefe de Planta' } };
  const tx = {
    usuario: {
      findUnique: async () => chief,
      findMany: async () => [],
      update: async ({ data }: any) => { writes++; return { ...chief, ...data }; },
    },
    tipoUsuario: {
      findFirst: async () => ({ idTipoUsuario: 3 }),
      findMany: async ({ select }: any) => {
        assert.equal(select.nombreTipo, true); assert.equal(select._count.select.usuarios.where.estado, true);
        return [{ nombreTipo: 'Jefe de Planta', _count: { usuarios: 1 } }, { nombreTipo: '  JEFE DE PLANTA  ', _count: { usuarios: Math.max(0, count - 1) } }, { nombreTipo: 'Ayudante', _count: { usuarios: 100 } }];
      },
    },
  };
  const call = async (method: string, path: string, body: unknown, actor = 2) => {
    const handler = (router as any).stack.find((layer: any) => layer.route?.path === path && layer.route.methods[method]).route.stack[0].handle;
    const res: any = { code: 200, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } };
    await handler({ params: { id: '1' }, user: { idUsuario: actor }, body }, res);
    return res;
  };
  try {
    prisma.$transaction = (async (operation: any, options: any) => {
      assert.equal(options.isolationLevel, 'Serializable'); return operation(tx);
    }) as any;
    let res = await call('patch', '/:id/estado', { estado: false });
    assert.equal(res.code, 409); assert.match(res.body.error, /último jefe de planta activo/); assert.equal(writes, 0);
    const form = { rut: '123456789', nombre: 'Jefe', apellido: 'Prueba', correo: 'jefe@example.com', telefono: '', id_tipo_usuario: 'Ayudante', estado: true };
    res = await call('put', '/:id', form); assert.equal(res.code, 409); assert.equal(writes, 0);
    res = await call('put', '/:id', { ...form, id_tipo_usuario: 'Jefe de plata', estado: false }); assert.equal(res.code, 409);
    count = 3;
    res = await call('patch', '/:id/estado', { estado: false }, 1); assert.equal(res.code, 403);
    res = await call('put', '/:id', { ...form, estado: false }, 1); assert.equal(res.code, 403);
    res = await call('patch', '/:id/estado', { estado: false }); assert.equal(res.code, 200);
    count = 2;
    res = await call('put', '/:id', form); assert.equal(res.code, 200);
    count = 1;
    res = await call('patch', '/:id/estado', { estado: true }); assert.equal(res.code, 200);
    let attempts = 0;
    prisma.$transaction = (async (operation: any) => {
      if (++attempts === 1) throw new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: '5.22.0' });
      return operation(tx);
    }) as any;
    assert.equal(await changeUser(async () => 'ok'), 'ok'); assert.equal(attempts, 2);
  } finally { prisma.$transaction = original; await prisma.$disconnect(); }
});

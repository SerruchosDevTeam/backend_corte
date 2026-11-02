import assert from 'node:assert/strict';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import router from '../src/routes/usuarios';

// Prueba los controladores sin escribir en la base de datos real.
test('crear y editar usuarios: datos, contraseñas y errores', async () => {
  const db = prisma.usuario;
  const originals = { findMany: db.findMany, findFirst: db.findFirst, findUnique: db.findUnique, create: db.create, update: db.update, findTipo: prisma.tipoUsuario.findFirst, transaction: prisma.$transaction };
  const handler = (method: string, path: string) => (router as any).stack.find((layer: any) => layer.route?.path === path && layer.route.methods[method]).route.stack[0].handle;
  const call = async (method: string, path: string, body: unknown, id = '2', actor = 1) => {
    const res: any = { code: 200, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } };
    await handler(method, path)({ body, params: { id }, user: { idUsuario: actor } }, res);
    return res;
  };
  const record = { idUsuario: 2, rut: '123456789', nombre: 'Ana', apellidoPaterno: 'Pérez', apellidoMaterno: 'Soto', correo: 'ana@example.com', telefono: null, estado: true, tipoUsuario: { nombreTipo: 'Ayudante' } };
  const form = { rut: '12.345.678-9', nombre: 'Ana', apellido: 'Pérez', apellido_materno: 'Soto', correo: 'ana@example.com', telefono: '', id_tipo_usuario: 'Ayudante' };
  let saved: any;
  let writes = 0;
  try {
    prisma.$transaction = (async (operation: any) => operation(prisma)) as any;
    db.findMany = (async () => []) as any;
    db.findFirst = (async () => null) as any;
    db.findUnique = (async () => record) as any;
    prisma.tipoUsuario.findFirst = (async () => ({ idTipoUsuario: 3 })) as any;
    db.create = db.update = (async ({ data }: any) => { writes++; saved = data; return { ...record, ...data }; }) as any;
    let res = await call('post', '/', form);
    assert.equal(res.code, 201);
    assert.equal(saved.rut, '123456789');
    assert.equal(saved.apellidoMaterno, 'Soto');
    assert.ok(await bcrypt.compare('56789', saved.contrasena));
    assert.equal('contrasena' in res.body.data, false);
    res = await call('get', '/:id', undefined);
    assert.equal(res.body.data.apellido_paterno, 'Pérez');
    assert.equal(res.body.data.apellido_materno, 'Soto');
    res = await call('put', '/:id', { ...form, nombre: 'Ana María', estado: false });
    assert.equal(res.code, 200);
    assert.equal(saved.nombre, 'Ana María');
    assert.equal(saved.estado, false);
    assert.equal('contrasena' in saved, false, 'editar datos no debe cambiar la contraseña');
    res = await call('put', '/:id', { ...form, estado: true, password: 'nueva-clave-123' });
    assert.ok(await bcrypt.compare('nueva-clave-123', saved.contrasena));
    const beforeInvalid = writes;
    res = await call('put', '/:id', { ...form, correo: 'incorrecto', estado: true });
    assert.equal(res.code, 400);
    for (const rut of ['12.345.678-9', '12.345.6789', '12345678-9', '123456789']) {
      db.findMany = (async ({ where, select }: any) => {
        assert.equal(where?.idUsuario.not, 2); assert.deepEqual(select, { rut: true });
        return [{ rut }];
      }) as any;
      res = await call('put', '/:id', { ...form, estado: true });
      assert.equal(res.code, 409);
    }
    assert.equal(writes, beforeInvalid);
    db.findMany = (async () => []) as any;
    db.update = (async () => { throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '5.22.0' }); }) as any;
    res = await call('put', '/:id', { ...form, estado: true });
    assert.equal(res.code, 409);
    db.findUnique = (async () => null) as any;
    res = await call('get', '/:id', undefined);
    assert.equal(res.code, 404);
  } finally {
    Object.assign(db, { findMany: originals.findMany, findFirst: originals.findFirst, findUnique: originals.findUnique, create: originals.create, update: originals.update });
    prisma.tipoUsuario.findFirst = originals.findTipo;
    prisma.$transaction = originals.transaction;
    await prisma.$disconnect();
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/lib/prisma';
import profile from '../src/routes/profile';
import { getWarehouseInventory } from '../src/controllers/warehouse-inventory.controller';

const response = () => ({ code: 200, body: null as any, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } });
test('perfil autenticado y separación de inventarios por ubicación', async () => {
  const original = { find: prisma.usuario.findUnique, update: prisma.usuario.update, bodegas: prisma.bodega.findMany, posiciones: prisma.palletPosicion.findMany, auditoria: prisma.auditoria.findMany };
  const route = (method: string) => (profile as any).stack.find((layer: any) => layer.route?.methods[method]).route.stack[0].handle;
  const hash = await bcrypt.hash('ActualClave123', 4);
  let write: any;
  let selected: any;
  let location: any;
  let positionsFilter: any;
  let active = true;
  try {
    prisma.usuario.findUnique = (async (args: any) => {
      assert.equal(args.where.idUsuario, 7);
      selected = args.select;
      return { idUsuario: 7, estado: active, correo: 'original@example.com', contrasena: args.select ? undefined : hash };
    }) as any;
    prisma.usuario.update = (async (args: any) => { write = args; return { idUsuario: 7, ...args.data }; }) as any;
    let res = response(); await route('get')({ user: { idUsuario: 7 }, query: { rut: 'otra-cuenta' } }, res);
    assert.equal(res.code, 200); assert.equal(selected.contrasena, undefined);
    res = response(); await route('put')({ user: { idUsuario: 7 }, body: { correo: 'nuevo@example.com', telefono: '912345678' } }, res);
    assert.equal(res.code, 200); assert.equal(write.where.idUsuario, 7); assert.equal('contrasena' in write.data, false);
    res = response(); await route('put')({ user: { idUsuario: 7 }, body: { correo: 'nuevo@example.com', telefono: '', idUsuario: 9 } }, res); assert.equal(res.code, 400);
    res = response(); await route('put')({ user: { idUsuario: 7 }, body: { correo: 'nuevo@example.com', telefono: '', password: 'NuevaClave12345', currentPassword: 'incorrecta' } }, res); assert.equal(res.code, 400);
    res = response(); await route('put')({ user: { idUsuario: 7 }, body: { correo: 'nuevo@example.com', telefono: '', password: 'NuevaClave12345', currentPassword: 'ActualClave123' } }, res);
    assert.equal(res.code, 200); assert.ok(await bcrypt.compare('NuevaClave12345', write.data.contrasena));
    prisma.bodega.findMany = (async (args: any) => { location = args.where.tipo; return [{ idBodega: location === 'PATIO' ? 10 : 20, nombre: location }]; }) as any;
    prisma.auditoria.findMany = (async () => []) as any;
    prisma.palletPosicion.findMany = (async (args: any) => {
      positionsFilter = args.where;
      return [{ cantidad: 12, posicion: { fila: 'A', columna: '1', nivel: 2, bodega: { nombre: location } }, pallet: { idPallet: 3, estado: 'PATIO', tipoEnvase: { nombreEnvase: 'Barril Euro 30L', activo: true }, lote: { codigoLote: 'L-1', fechaProducida: new Date('2025-12-30'), tipoCerveza: { nombreCerveza: 'IPA' } }, fechaIngreso: new Date('2026-01-01'), fechaVencimiento: new Date('2026-12-01') } }];
    }) as any;
    for (const [key, type, id] of [['patio', 'PATIO', 10], ['bodega-2', 'CAMARA_FRIO_2', 20]]) {
      res = response(); await getWarehouseInventory({ params: { location: key }, user: { idUsuario: 7 } } as any, res as any);
      assert.equal(location, type); assert.deepEqual(positionsFilter, { posicion: { idBodega: { in: [id] } }, pallet: { is: { estado: { notIn: ['ELIMINADO', 'DESARMADO'] } } } });
      assert.equal(res.body.data.rows[0].envase, 'Barril Euro 30L'); assert.equal(res.body.data.rows[0].cantidad, 12);
      assert.equal(res.body.data.rows[0].fechaEnvasado, '2025-12-30T00:00:00.000Z');
      assert.equal(res.body.data.rows[0].cerveza, 'IPA');
    }
    prisma.auditoria.findMany = (async () => [{ idEntidad: 3, detalle: '2025-12-25' }]) as any;
    res = response(); await getWarehouseInventory({ params: { location: 'patio' }, user: { idUsuario: 7 } } as any, res as any);
    assert.equal(res.body.data.rows[0].fechaEnvasado, '2025-12-25T00:00:00.000Z');
    active = false;
    res = response(); await getWarehouseInventory({ params: { location: 'patio' }, user: { idUsuario: 7 } } as any, res as any); assert.equal(res.code, 403);
    res = response(); await route('get')({ user: { idUsuario: 7 } }, res); assert.equal(res.code, 403);
  } finally {
    prisma.usuario.findUnique = original.find; prisma.usuario.update = original.update;
    prisma.bodega.findMany = original.bodegas; prisma.palletPosicion.findMany = original.posiciones;
    prisma.auditoria.findMany = original.auditoria;
    await prisma.$disconnect();
  }
});

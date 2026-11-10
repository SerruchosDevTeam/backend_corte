import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCompleteInventory } from '../src/services/warehouse-inventory.service';
import warehousesRouter from '../src/routes/warehouses';
import { requireAuth } from '../src/middlewares/auth.middleware';
import { prisma } from '../src/lib/prisma';

test('inventario conjunto: incluye las tres ubicaciones, fechas y saldo en ubicación', async () => {
  const warehouses = [
    { idBodega: 2, nombre: 'Cámara principal', tipo: 'CAMARA_FRIO_1' },
    { idBodega: 7, nombre: 'Patio', tipo: 'PATIO' },
    { idBodega: 19, nombre: 'Bodega 2', tipo: 'CAMARA_FRIO_2' },
    { idBodega: 30, nombre: 'Despacho', tipo: 'DESPACHO' },
  ];
  const client = {
    usuario: { findUnique: async () => ({ estado: true }) },
    bodega: { findMany: async ({ where }: any) => {
      assert.deepEqual(where.tipo.in, ['CAMARA_FRIO_1', 'PATIO', 'CAMARA_FRIO_2']);
      return warehouses.filter(warehouse => where.tipo.in.includes(warehouse.tipo));
    } },
    palletPosicion: { findMany: async ({ where, include }: any) => {
      assert.deepEqual(where.posicion.idBodega.in, [2, 7, 19]);
      assert.deepEqual(where.pallet, { estado: { not: 'ELIMINADO' } });
      assert.ok(include.pallet.include.lote.include.tipoCerveza);
      return warehouses.filter(warehouse => where.posicion.idBodega.in.includes(warehouse.idBodega)).map((warehouse, i) => ({
        cantidad: 12 + i,
        posicion: { idBodega: warehouse.idBodega, fila: 'A', columna: '2', nivel: 1, bodega: warehouse },
        pallet: {
          idPallet: i + 1, cantidadProductos: 99, estado: warehouse.tipo === 'PATIO' ? 'PATIO' : 'EN_CAMARA',
          tipoEnvase: { nombreEnvase: i ? 'Barril Euro 30L' : 'Caja Latas', activo: i !== 2 },
          lote: { codigoLote: 'L-' + i, fechaProducida: new Date('2026-10-01T00:00:00Z'), tipoCerveza: { nombreCerveza: 'Ámbar' } },
          fechaIngreso: new Date('2026-10-02T00:00:00Z'), fechaVencimiento: new Date('2026-12-01T00:00:00Z'),
        },
      }));
    } },
    auditoria: { findMany: async () => [] },
  } as unknown as typeof prisma;
  const result = await getCompleteInventory(7, client);
  assert.equal(result.warehouses.length, 3);
  assert.deepEqual(result.rows.map(row => row.idBodega), [2, 7, 19]);
  assert.deepEqual(result.rows.map(row => row.cantidad), [12, 13, 14]);
  assert.equal(result.rows[0].fechaEnvasado, '2026-10-01');
  assert.equal(result.rows[0].fechaIngreso, '2026-10-02');
  assert.equal(result.rows[0].vencimiento, '2026-12-01');
  assert.equal(result.rows[1].envase, 'Barril Euro 30L');
  assert.equal(result.rows[2].envaseActivo, false);
});

test('inventario vacío distingue ubicaciones sin configurar; usuario inactivo no consulta stock', async () => {
  let active = true;
  let reads = 0;
  const client = {
    usuario: { findUnique: async () => ({ estado: active }) },
    bodega: { findMany: async () => { reads++; return []; } },
    palletPosicion: { findMany: async () => { reads++; return []; } },
  } as unknown as typeof prisma;
  assert.deepEqual(await getCompleteInventory(7, client), { warehouses: [], rows: [] });
  active = false;
  await assert.rejects(getCompleteInventory(7, client), (error: any) => error.status === 403);
  assert.equal(reads, 2);
});

test('el endpoint de inventario exige autenticación antes del controlador', () => {
  const stack = (warehousesRouter as any).stack;
  const routeIndex = stack.findIndex((entry: any) => entry.route?.path === '/inventory');
  const layer = stack[routeIndex];
  assert.ok(layer.route.methods.get);
  const routerAuthIndex = stack.findIndex((entry: any) => !entry.route && entry.handle === requireAuth);
  const routeAuth = layer.route.stack[0].handle === requireAuth;
  assert.ok(routeAuth || (routerAuthIndex !== -1 && routerAuthIndex < routeIndex));
});

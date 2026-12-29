import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import { requireAuth } from '../src/middlewares/auth.middleware';
import { prisma } from '../src/lib/prisma';
import { getWarehouseGrid } from '../src/services/warehouse.service';
import palletsRouter from '../src/routes/pallets';
import warehousesRouter from '../src/routes/warehouses';

test('las rutas de cámara e ingresos rechazan solicitudes sin sesión antes de consultar datos', async () => {
  for (const [router, method, url] of [
    [palletsRouter, 'GET', '/lista'], [palletsRouter, 'POST', '/'], [palletsRouter, 'GET', '/1/notas'],
    [warehousesRouter, 'GET', '/main/grid'], [warehousesRouter, 'GET', '/1/grid'],
  ] as const) {
    const response = { code: 200, status(code: number) { this.code = code; return this; }, json(body: any) { assert.equal(body.success, false); return this; } };
    router({ method, url, headers: {} } as any, response as any, () => assert.fail('No debe continuar sin token'));
    assert.equal(response.code, 401);
  }
});

test('CP-AUTH-05: token firmado vencido devuelve 401 y no ejecuta la operación protegida', async () => {
  const secret = process.env.JWT_SECRET || 'corte_jwt_secret_key_2024_secure';
  const original = prisma.usuario.findUnique;
  try {
    prisma.usuario.findUnique = (async () => ({ estado: true })) as any;
    for (const [expiresIn, expected] of [[-60, 401], [3600, 200]] as const) {
      const token = jwt.sign({ idUsuario: 7, rut: '12345678-5', rol: 'JEFE_PLANTA' }, secret, { expiresIn });
      let called = false;
      const response = { code: 200, body: undefined as any, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } };
      await requireAuth({ headers: { authorization: `Bearer ${token}` } } as any, response as any, () => { called = true; });
      assert.equal(response.code, expected);
      assert.equal(called, expected === 200);
      if (expected === 401) assert.equal(response.body.success, false);
    }
  } finally {
    prisma.usuario.findUnique = original;
  }
});

test('US21-CP-01: la cámara entrega el vencimiento persistido aunque cambie la vida útil del estilo', async () => {
  const original = {
    bodega: prisma.bodega.findUnique,
    posiciones: prisma.palletPosicion.findMany,
    auditoria: prisma.auditoria.findMany,
    palletCount: prisma.pallet.count,
  };
  try {
    prisma.bodega.findUnique = (async () => ({ idBodega: 1, nombre: 'Cámara', tipo: 'CAMARA_FRIO_1', capacidad: 45 })) as any;
    prisma.auditoria.findMany = (async () => []) as any;
    prisma.pallet.count = (async () => 0) as any;
    prisma.palletPosicion.findMany = (async () => [{
      posicion: { fila: 'A', columna: '1', nivel: 1 },
      pallet: {
        idPallet: 1, estado: 'EN_CAMARA', cantidadProductos: 10,
        fechaIngreso: new Date('2026-08-02T00:00:00Z'),
        fechaVencimiento: new Date('2026-11-09T00:00:00Z'),
        lote: { codigoLote: 'QA-VIDA-UTIL', fechaProducida: new Date('2026-08-01T00:00:00Z'), tipoCerveza: { nombreCerveza: 'Lager', vidaUtil: 200 } },
        tipoEnvase: { nombreEnvase: 'Caja Latas' }, notasCalidad: [],
      },
    }]) as any;
    const result = await getWarehouseGrid('1');
    assert.equal(result.pallets[0].fechaVencimiento, '2026-11-09T00:00:00.000Z');
    assert.equal(result.pallets[0].fechaEnvasado, '2026-08-01T00:00:00.000Z');
    assert.equal(result.pallets[0].fechaIngreso, '2026-08-02T00:00:00.000Z');
    // El envase se agrupa como «Lata», pero el nombre real viaja aparte para elegir el ícono.
    assert.equal(result.pallets[0].envase, 'Lata');
    assert.equal(result.pallets[0].envaseNombre, 'Caja Latas');
    prisma.auditoria.findMany = (async () => [{ idEntidad: 1, detalle: '2026-07-26' }]) as any;
    const corrected = await getWarehouseGrid('1');
    assert.equal(corrected.pallets[0].fechaEnvasado, '2026-07-26T00:00:00.000Z');
  } finally {
    prisma.bodega.findUnique = original.bodega;
    prisma.palletPosicion.findMany = original.posiciones;
    prisma.auditoria.findMany = original.auditoria;
    prisma.pallet.count = original.palletCount;
    await prisma.$disconnect();
  }
});

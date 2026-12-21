import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getBodega2Stock } from '../src/services/bodega2.service';

test('HU-18 CA-01/02: rechaza usuario inactivo antes de consultar Bodega 2', async () => {
  const db = {
    usuario: { findUnique: async () => ({ estado: false }) },
    bodega: { findFirst: async () => { throw new Error('No debe consultar bodega'); } },
    tipoEnvase: { findMany: async () => [] },
    stockBodega2: { findMany: async () => [] },
  } as any;
  await assert.rejects(getBodega2Stock(4, db), (e: any) => e.status === 403);
});

test('HU-18 CA-01/02: informa Bodega 2 sin configurar y usa fallback de 72 cajas si falta envase', async () => {
  const db = {
    usuario: { findUnique: async () => ({ estado: true }) },
    bodega: { findFirst: async () => null },
    tipoEnvase: { findMany: async () => [] },
    stockBodega2: { findMany: async () => [] },
  } as any;
  const res = await getBodega2Stock(1, db);
  assert.equal(res.configured, false);
  assert.equal(res.bodega, null);
  assert.equal(res.maxCajasPorPallet, 72);
  assert.deepEqual(res.rows, []);
});

test('HU-18 CA-01/02: devuelve cajas por lote, vencimiento y tope configurado de Caja Latas', async () => {
  const db = {
    usuario: { findUnique: async () => ({ estado: true }) },
    bodega: { findFirst: async () => ({ idBodega: 2, nombre: 'Bodega 2' }) },
    tipoEnvase: {
      findMany: async () => [
        { idEnvase: 1, nombreEnvase: 'Barril Euro', cantidadMaxima: 16, activo: true },
        { idEnvase: 3, nombreEnvase: 'Caja Latas', cantidadMaxima: 72, activo: true },
      ],
    },
    stockBodega2: {
      findMany: async () => [
        {
          idStock: 10,
          idLote: 16,
          cantidadCajas: 105,
          fechaActualizacion: new Date('2026-12-10T18:00:00Z'),
          lote: {
            codigoLote: '26-016',
            fechaProducida: new Date('2026-12-01T00:00:00Z'),
            tipoCerveza: { nombreCerveza: 'IPA', vidaUtil: 60 },
          },
        },
      ],
    },
  } as any;

  const res = await getBodega2Stock(1, db);
  assert.equal(res.configured, true);
  assert.equal(res.maxCajasPorPallet, 72);
  assert.deepEqual(res.envaseLatas, { idEnvase: 3, nombreEnvase: 'Caja Latas' });
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].lote, '26-016');
  assert.equal(res.rows[0].cerveza, 'IPA');
  assert.equal(res.rows[0].cantidadCajas, 105);
  assert.equal(res.rows[0].fechaEnvasado, '2026-12-01T00:00:00.000Z');
  assert.equal(res.rows[0].vencimiento, '2027-01-30T00:00:00.000Z');
});

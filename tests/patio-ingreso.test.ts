import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPatioIngreso } from '../src/services/patio-ingreso.service';
import { patioIngresoSchema } from '../src/schemas/patio-ingreso.schema';

const input = {
  codigoLote: '26-501', idCerveza: 4, envase: 'Barril' as const,
  cantidad: 32, numeroPallets: 5, fechaEnvasado: '2026-10-20T12:00:00.000Z',
  notaCalidad: 'Lote revisado', fotos: ['data:image/png;base64,aGVsbG8='],
};

test('ingreso de Patio: crea cinco pallets del mismo lote y cinco filas visibles', async () => {
  const writes: Record<string, any> = {};
  const tx = {
    lote: { create: async ({ data }: any) => { writes.lote = data; return { idLote: 17, codigoLote: data.codigoLote }; } },
    posicion: { upsert: async ({ where }: any) => { writes.position = where; return { idPosicion: 8 }; } },
    pallet: {
      createMany: async ({ data }: any) => { writes.pallets = data; return { count: data.length }; },
      findMany: async () => [101, 102, 103, 104, 105].map(idPallet => ({ idPallet })),
    },
    palletPosicion: { createMany: async ({ data }: any) => { writes.positions = data; } },
    notaCalidad: { createMany: async ({ data }: any) => { writes.notes = data; } },
  };
  const db = {
    tipoCerveza: { findFirst: async () => ({ idCerveza: 4, nombreCerveza: 'Stout', vidaUtil: 180 }) },
    tipoEnvase: { findMany: async () => [{ idEnvase: 2, nombreEnvase: 'Barril Euro 30L' }] },
    bodega: { findFirst: async () => ({ idBodega: 3, nombre: 'El Patio' }) },
    $transaction: async (callback: any) => callback(tx),
  } as any;
  const result = await createPatioIngreso(7, input, db);

  assert.equal(result.rows.length, 5);
  assert.deepEqual(result.rows.map(row => row.id), [101, 102, 103, 104, 105]);
  for (const row of result.rows) {
    assert.equal(row.lote, '26-501'); assert.equal(row.cerveza, 'Stout');
    assert.equal(row.envase, 'Barril Euro 30L'); assert.equal(row.cantidad, 32);
    assert.equal(row.estado, 'PATIO'); assert.equal(row.fechaEnvasado, input.fechaEnvasado);
  }
  assert.equal(writes.pallets.length, 5);
  assert.ok(writes.pallets.every((pallet: any) => pallet.idLote === 17 && pallet.cantidadProductos === 32 && pallet.estado === 'PATIO'));
  assert.equal(writes.positions.length, 5);
  assert.deepEqual(writes.positions.map((position: any) => position.idPallet), [101, 102, 103, 104, 105]);
  assert.ok(writes.positions.every((position: any) => position.idPosicion === 8));
  assert.equal(writes.notes.length, 5);
  assert.ok(writes.notes.every((note: any) => note.idUsuario === 7 && note.contenido === 'Lote revisado'));
  assert.deepEqual(JSON.parse(writes.lote.fotos), input.fotos);
});

test('ingreso de Patio: rechaza cantidades y fotos inválidas', () => {
  for (const bad of [
    { ...input, numeroPallets: 0 },
    { ...input, cantidad: 61 },
    { ...input, fotos: ['data:text/html;base64,aGVsbG8='] },
    { ...input, fotos: Array(6).fill(input.fotos[0]) },
  ]) assert.equal(patioIngresoSchema.safeParse(bad).success, false);
});

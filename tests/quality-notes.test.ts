import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agregarNotaCalidad, PalletOperationError } from '../src/services/pallet-operations.service';
import { notaCalidadSchema } from '../src/schemas/pallet-operations.schema';
import { crearPalletSchema } from '../src/schemas/pallet.schema';

test('notas de calidad: valida texto y guarda en pallets dentro y fuera de cámara', async () => {
  assert.equal(notaCalidadSchema.safeParse({ nota: ' ' }).success, false);
  assert.equal(notaCalidadSchema.safeParse({ nota: 'x'.repeat(2001) }).success, false);
  assert.equal(notaCalidadSchema.safeParse({ nota: 'Observación', posicion: {} }).success, false);
  const saved: any[] = [];
  for (const estado of ['EN_CAMARA', 'EN_CAMION', 'ENTREGADO']) {
    const client = { $transaction: async (callback: any) => callback({
      usuario: { findUnique: async () => ({ estado: true }) },
      pallet: { findUnique: async () => ({ idPallet: 9, estado }) },
      notaCalidad: { create: async ({ data }: any) => saved.push(data) },
    }) } as any;
    assert.deepEqual(await agregarNotaCalidad(3, 9, '  Temperatura correcta  ', client), { guardado: true });
  }
  assert.equal(saved.length, 3);
  assert.ok(saved.every(n => n.idPallet === 9 && n.idUsuario === 3 && n.contenido === 'Temperatura correcta'));
});

test('notas de calidad: no escribe para una cuenta inactiva o un pallet inexistente', async () => {
  for (const [active, exists, status] of [[false, true, 403], [true, false, 404]] as const) {
    const client = { $transaction: async (callback: any) => callback({
      usuario: { findUnique: async () => ({ estado: active }) },
      pallet: { findUnique: async () => exists ? { idPallet: 9 } : null },
      notaCalidad: { create: async () => assert.fail('No debe escribir una nota') },
    }) } as any;
    await assert.rejects(agregarNotaCalidad(3, 9, 'Nota', client), (error: unknown) => error instanceof PalletOperationError && error.status === status);
  }
});

test('ingreso: rechaza cantidades inválidas antes de consultar o escribir en la base de datos', () => {
  for (const cantidadCajas of [0, -1, 1001, 1.5, 'abc', '', '1e999', '1e1', ' ']) {
    const result = crearPalletSchema.safeParse({ cantidadCajas, codigoLoteNuevo: '26-001', fechaProducida: '2026-01-01', estilo: 'Porter', envase: 'Barril', posicion: { row: 0, col: 3 } });
    assert.equal(result.success, false);
    assert.match(result.error!.issues.map(issue => issue.message).join(' '), /entero mayor que 0|superar 1000/);
  }
});

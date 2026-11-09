import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agregarNotaCalidad, listarNotasCalidad, PalletOperationError } from '../src/services/pallet-operations.service';
import { notaCalidadSchema } from '../src/schemas/pallet-operations.schema';
import { createPallet } from '../src/services/pallet.service';
import { prisma } from '../src/lib/prisma';

test('notas de calidad: consulta el historial del pallet solicitado y distingue uno inexistente', async (t) => {
  const original = prisma.pallet.findUnique;
  t.after(() => { prisma.pallet.findUnique = original; });
  prisma.pallet.findUnique = (async ({ where, select }: any) => {
    assert.equal(where.idPallet, 9);
    assert.deepEqual(select.notasCalidad.orderBy, [{ fecha: 'desc' }, { idNota: 'desc' }]);
    return { notasCalidad: [{ contenido: 'Reciente' }, { contenido: 'Anterior' }] };
  }) as any;
  assert.deepEqual(await listarNotasCalidad(9), ['Reciente', 'Anterior']);
  prisma.pallet.findUnique = (async () => null) as any;
  await assert.rejects(listarNotasCalidad(9), (error: unknown) => error instanceof PalletOperationError && error.status === 404);
});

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

test('ingreso: rechaza cantidades inválidas antes de consultar o escribir en la base de datos', async () => {
  for (const cantidadCajas of [0, -1, 61, 1.5, 'abc', '', '1e999', '1e1', ' ']) {
    await assert.rejects(createPallet({ cantidadCajas, codigoLoteNuevo: 'TEST', fechaProducida: new Date().toISOString(), estilo: 'Porter', envase: 'Barril', posicion: { row: 0, col: 3 } }), /entero entre 1 y 60/);
  }
});

test('ingreso: inserta en una torre sin duplicar niveles y guarda nota y movimientos juntos', async (t) => {
  const original = { cervezas: prisma.tipoCerveza.findMany, envases: prisma.tipoEnvase.findMany, transaction: prisma.$transaction };
  t.after(() => { prisma.tipoCerveza.findMany = original.cervezas; prisma.tipoEnvase.findMany = original.envases; prisma.$transaction = original.transaction; });
  prisma.tipoCerveza.findMany = (async () => [{ idCerveza: 1, nombreCerveza: 'Porter', vidaUtil: 60 }]) as any;
  prisma.tipoEnvase.findMany = (async () => [{ idEnvase: 1, nombreEnvase: 'Barril Euro' }]) as any;
  const posiciones = [1, 2, 3, 4].map(nivel => ({ idPosicion: nivel, nivel, idBodega: 1, fila: 'A', columna: '5' }));
  let active = true, failNote = false;
  let state = { entries: [1, 2].map(nivel => ({ idPallet: nivel, idPosicion: nivel, cantidad: 10, posicion: posiciones[nivel - 1], pallet: { tipoEnvase: { nombreEnvase: 'Barril Euro' } } })), pallets: [] as any[], notes: [] as any[], movements: [] as any[] };
  prisma.$transaction = (async (callback: any, options: any) => {
    assert.equal(options.isolationLevel, 'Serializable');
    const draft = structuredClone(state);
    const result = await callback({
      usuario: { findUnique: async () => ({ estado: active }) }, bodega: { findFirst: async () => ({ idBodega: 1 }) },
      posicion: { findMany: async () => posiciones },
      palletPosicion: {
        findMany: async () => structuredClone(draft.entries).sort((a, b) => a.posicion.nivel - b.posicion.nivel),
        update: async ({ where, data }: any) => { Object.assign(draft.entries.find(p => p.idPallet === where.idPallet)!, data, { posicion: posiciones[data.idPosicion - 1] }); },
        create: async ({ data }: any) => { draft.entries.push({ ...data, posicion: posiciones[data.idPosicion - 1], pallet: { tipoEnvase: { nombreEnvase: 'Barril Euro' } } }); },
      },
      lote: { upsert: async ({ create }: any) => ({ idLote: 1, ...create }) },
      pallet: { create: async ({ data }: any) => { draft.pallets.push(data); return { idPallet: 9, ...data }; } },
      notaCalidad: { create: async ({ data }: any) => { if (failNote) throw new Error('Nota fallida'); draft.notes.push(data); } },
      movimiento: { createMany: async ({ data }: any) => { draft.movements.push(...data); } },
    });
    state = draft; return result;
  }) as any;
  const input = { cantidadCajas: 10, codigoLoteNuevo: 'QA-INGRESO', fechaProducida: '2026-10-01T00:00:00Z', estilo: 'Porter', envase: 'Barril', posicion: { row: 0, col: 4, nivel: 2 }, notaCalidad: '  Conforme  ' };
  const initial = structuredClone(state);
  failNote = true;
  await assert.rejects(createPallet(input, 3), /Nota fallida/);
  assert.deepEqual(state, initial);
  failNote = false;
  await createPallet(input, 3);
  assert.deepEqual(state.entries.map(p => [p.idPallet, p.posicion.nivel]), [[1, 1], [2, 3], [9, 2]]);
  assert.equal(state.pallets[0].fechaVencimiento.toISOString(), '2026-11-30T00:00:00.000Z');
  assert.equal(state.notes[0].contenido, 'Conforme');
  assert.equal(state.notes[0].idUsuario, 3);
  assert.deepEqual(state.movements.map(m => [m.idPallet, m.idPosicionOrigen, m.idPosicionDestino]), [[2, 2, 3], [9, undefined, 2]]);
  const saved = structuredClone(state);
  active = false;
  await assert.rejects(createPallet(input, 3), /no está activa/);
  active = true;
  await assert.rejects(createPallet({ ...input, envase: 'Lata' }, 3), /primer nivel|no encontrado/);
  await assert.rejects(createPallet({ ...input, posicion: { row: 0, col: 0, nivel: 1 } }, 3), /zona/);
  assert.deepEqual(state, saved);
});

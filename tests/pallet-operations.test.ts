import assert from 'node:assert/strict';
import { test } from 'node:test';
import { palletOperation } from '../src/services/pallet-operations.service';
import { dispatchSchema } from '../src/schemas/pallet-operations.schema';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { despacharPallet } from '../src/controllers/pallet-operations.controller';

function database(withStalePallets = false) {
  const positions = [3, 4, 5].flatMap(col => [1, 2, 3, 4].map(nivel => ({ idPosicion: col * 10 + nivel, fila: 'A', columna: String(col + 1), nivel, idBodega: 1 })));
  const make = (id: number, pos: number) => ({ idPallet: id, idPosicion: pos, cantidad: 10, pallet: { cantidadProductos: 10, estado: 'EN_CAMARA', tipoEnvase: { nombreEnvase: 'Barril Euro' } }, posicion: positions.find(p => p.idPosicion === pos)! });
  const staleEntries = withStalePallets
    ? [1, 2, 3, 4].map(nivel => {
        const entry = make(90 + nivel, 50 + nivel);
        entry.pallet.estado = 'EN_CAMION';
        return entry;
      })
    : [];
  let state = { entries: [make(1, 31), make(2, 32), make(3, 41), ...staleEntries], movements: [] as any[], status: 'EN_CAMARA' };
  let active = true; let role = 'Jefe de planta'; let revision = 0; let failMovement = false;
  const db = { $transaction: async (callback: any, options: any) => {
    assert.equal(options.isolationLevel, 'Serializable');
    const readRevision = revision;
    const draft = structuredClone(state);
    const result = await callback({
      usuario: { findUnique: async () => ({ estado: active, tipoUsuario: { permisos: role === 'Ayudante' || role === 'Personal de reparto' ? [] : [{ permiso: { nombrePermiso: 'pallets.reorganizar' } }] } }) },
      bodega: { findFirst: async () => ({ idBodega: 1 }) },
      posicion: { findMany: async ({ where }: any) => positions.filter(p => !where.OR || where.OR.some((c: any) => c.fila === p.fila && c.columna === p.columna)) },
      palletPosicion: {
        findMany: async ({ where }: any) => structuredClone(draft.entries.filter(e =>
          (!where.idPallet || where.idPallet.in.includes(e.idPallet)) &&
          (!where.posicion.OR || where.posicion.OR.some((c: any) => c.fila === e.posicion.fila && c.columna === e.posicion.columna))
        )),
        delete: async ({ where }: any) => { draft.entries = draft.entries.filter(e => e.idPallet !== where.idPallet); },
        update: async ({ where, data }: any) => { const entry = draft.entries.find(e => e.idPallet === where.idPallet)!; Object.assign(entry, data); if (data.idPosicion !== undefined) entry.posicion = positions.find(p => p.idPosicion === data.idPosicion)!; },
      },
      pallet: { update: async ({ where, data }: any) => { Object.assign(draft.entries.find(e => e.idPallet === where.idPallet)!.pallet, data); if (data.estado) draft.status = data.estado; } },
      movimiento: { create: async ({ data }: any) => { if (failMovement) throw new Error('Movimiento fallido'); draft.movements.push(data); } },
      notaCalidad: { create: async () => {} },
    });
    if (readRevision !== revision) throw new Prisma.PrismaClientKnownRequestError('Conflicto serializable', { code: 'P2034', clientVersion: 'test' });
    state = draft; revision++; return result;
  } } as any;
  return { db, state: () => state, actor: (a: boolean, r: string) => { active = a; role = r; }, failMovement: () => { failMovement = true; } };
}
const loc = (col: number, nivel = 1) => ({ row: 0, col, nivel });

test('US18-CP-03: 10 menos 4 conserva saldo, estado y posición; rechaza 7 y 0 sin nuevas salidas', async () => {
  const mock = database();
  mock.actor(true, 'Personal de reparto');
  const posiciones = mock.state().entries.map(p => [p.idPallet, p.idPosicion]);
  const result = await palletOperation(5, { kind: 'dispatch', id: 1, destino: 'Despacho QA parcial', cantidad: 4 }, mock.db);
  assert.deepEqual(result, { guardado: true, cantidadDespachada: 4, saldo: 6 });
  const item = mock.state().entries.find(p => p.idPallet === 1)!;
  assert.equal(item.cantidad, 6);
  assert.equal(item.pallet.cantidadProductos, 6);
  assert.equal(item.pallet.estado, 'EN_CAMARA');
  assert.deepEqual(mock.state().entries.map(p => [p.idPallet, p.idPosicion]), posiciones);
  assert.equal(mock.state().entries.reduce((total, p) => total + p.cantidad, 0), 26);
  assert.equal(mock.state().movements.length, 1);
  assert.equal(mock.state().movements[0].cantidad, 4);
  assert.equal(mock.state().movements[0].destino, 'Despacho QA parcial');
  for (const cantidad of [7, 0, -1, 1.5, NaN, Infinity]) {
    const before = structuredClone(mock.state());
    await assert.rejects(palletOperation(5, { kind: 'dispatch', id: 1, destino: 'QA', cantidad }, mock.db), /saldo disponible/);
    assert.deepEqual(mock.state(), before);
  }
  assert.deepEqual(await palletOperation(5, { kind: 'dispatch', id: 1, destino: 'QA', cantidad: 6 }, mock.db), { guardado: true, cantidadDespachada: 6, saldo: 0 });
  assert.equal(mock.state().status, 'EN_CAMION');
  assert.equal(mock.state().entries.some(p => p.idPallet === 1), false);
  assert.equal(mock.state().entries.find(p => p.idPallet === 2)!.idPosicion, 31);
  assert.deepEqual(mock.state().movements.filter(m => m.destino).map(m => m.cantidad), [4, 6]);
});

test('US18-CP-03: contrato de cantidad estricta y despacho completo compatible', () => {
  assert.equal(dispatchSchema.safeParse({ destino: 'QA' }).success, true);
  assert.equal(dispatchSchema.safeParse({ destino: 'QA', cantidad: 4 }).success, true);
  for (const cantidad of [null, '4', '', 0, -1, 1.5, NaN, Infinity, 2147483648]) {
    assert.equal(dispatchSchema.safeParse({ destino: 'QA', cantidad }).success, false);
  }
});

test('US18-CP-03: falla de movimiento revierte ambos saldos y no registra salidas', async () => {
  const mock = database(); const before = structuredClone(mock.state());
  mock.failMovement();
  await assert.rejects(palletOperation(5, { kind: 'dispatch', id: 1, destino: 'QA', cantidad: 4 }, mock.db), /Movimiento fallido/);
  assert.deepEqual(mock.state(), before);
});

test('US18-CP-03: conflicto serializable simulado evita confirmar dos descuentos incompatibles', async () => {
  const mock = database();
  const results = await Promise.allSettled([1, 2].map(() => palletOperation(5, { kind: 'dispatch', id: 1, destino: 'QA', cantidad: 6 }, mock.db)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal(rejected.reason.code, 'P2034');
  assert.equal(mock.state().entries.find(p => p.idPallet === 1)!.cantidad, 4);
  assert.equal(mock.state().entries.find(p => p.idPallet === 1)!.pallet.cantidadProductos, 4);
  assert.equal(mock.state().movements.length, 1);
});

test('US18-CP-03: controlador conserva cantidad, rechaza inputs y responde 409 al conflicto', async () => {
  const original = prisma.$transaction;
  const mock = database();
  const response = () => ({ code: 200, body: null as any, status(code: number) { this.code = code; return this; }, json(body: unknown) { this.body = body; return this; } });
  const invoke = async (body: unknown) => {
    const res = response();
    await despacharPallet({ params: { id: '1' }, body, user: { idUsuario: 5 } } as any, res as any, () => {});
    return res;
  };
  try {
    prisma.$transaction = mock.db.$transaction;
    const res = await invoke({ destino: 'QA', cantidad: 4 });
    assert.equal(res.code, 200);
    assert.equal(res.body.data.saldo, 6);
    assert.equal(mock.state().entries[0].pallet.cantidadProductos, 6);
    const before = structuredClone(mock.state());
    for (const cantidad of [7, 0, '4', null, -1, 1.5]) assert.equal((await invoke({ destino: 'QA', cantidad })).code, 400);
    assert.deepEqual(mock.state(), before);
    prisma.$transaction = (async () => { throw new Prisma.PrismaClientKnownRequestError('Conflicto', { code: 'P2034', clientVersion: 'test' }); }) as any;
    const conflict = await invoke({ destino: 'QA', cantidad: 4 });
    assert.equal(conflict.code, 409);
    assert.equal(conflict.body.success, false);
    assert.deepEqual(mock.state(), before);
  } finally { prisma.$transaction = original; }
});

test('despacho libera la cámara, compacta la torre y registra una sola salida', async () => {
  const mock = database();
  await palletOperation(5, { kind: 'dispatch', id: 1, destino: 'Cliente de prueba' }, mock.db);
  assert.equal(mock.state().status, 'EN_CAMION');
  assert.equal(mock.state().entries.some(p => p.idPallet === 1), false);
  assert.equal(mock.state().entries.find(p => p.idPallet === 2)!.idPosicion, 31);
  assert.equal(mock.state().movements[0].destino, 'Cliente de prueba');
  assert.equal(mock.state().movements[0].idUsuario, 5);
  const before = structuredClone(mock.state());
  await assert.rejects(palletOperation(5, { kind: 'dispatch', id: 1, destino: 'Otro cliente' }, mock.db), /ya salió/);
  assert.deepEqual(mock.state(), before);
});
test('reorganización conserva movimientos repetidos, compacta e inserta niveles', async () => {
  const mock = database();
  await palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }, { id: 1, posicion: loc(5) }], expected: [{ id: 1, posicion: loc(3) }, { id: 2, posicion: loc(3, 2) }, { id: 3, posicion: loc(4) }] }, mock.db);
  assert.equal(mock.state().entries.find(p => p.idPallet === 1)!.idPosicion, 51);
  assert.equal(mock.state().entries.find(p => p.idPallet === 2)!.idPosicion, 31);
  assert.equal(mock.state().entries.find(p => p.idPallet === 3)!.idPosicion, 41);
});
test('HU12-CP-03: la distribución final permite intercambiar celdas llenas y guarda un movimiento por pallet', async () => {
  const mock = database();
  const expected = [{ id: 1, posicion: loc(3) }, { id: 2, posicion: loc(3, 2) }, { id: 3, posicion: loc(4) }];
  await palletOperation(5, { kind: 'layout', moves: [{ id: 1, posicion: loc(4) }, { id: 2, posicion: loc(4, 2) }, { id: 3, posicion: loc(3) }], expected }, mock.db);
  assert.deepEqual(mock.state().entries.filter(e => e.pallet.estado === 'EN_CAMARA').map(e => [e.idPallet, e.idPosicion]), [[1, 41], [2, 42], [3, 31]]);
  assert.equal(mock.state().movements.length, 3);
});

test('HU12-CP-03: la distribución final rechaza llenar de más, niveles repetidos y zonas ajenas sin escribir', async () => {
  const mock = database();
  const expected = [{ id: 1, posicion: loc(3) }, { id: 2, posicion: loc(3, 2) }, { id: 3, posicion: loc(4) }];
  await assert.rejects(palletOperation(5, { kind: 'layout', moves: [{ id: 1, posicion: loc(4) }, { id: 2, posicion: loc(4) }], expected }, mock.db), /mismo nivel/);
  await assert.rejects(palletOperation(5, { kind: 'layout', moves: [{ id: 1, posicion: loc(0) }], expected }, mock.db), /zona/);
  assert.equal(mock.state().movements.length, 0);
});

test('reorganización ignora posiciones antiguas de pallets que ya salieron de cámara', async () => {
  const mock = database(true);
  const staleBefore = mock.state().entries.filter(p => p.pallet.estado === 'EN_CAMION').map(p => [p.idPallet, p.idPosicion]);
  await palletOperation(5, {
    kind: 'move',
    moves: [{ id: 1, posicion: loc(5) }],
    expected: [{ id: 1, posicion: loc(3) }, { id: 2, posicion: loc(3, 2) }, { id: 3, posicion: loc(4) }],
  }, mock.db);
  assert.equal(mock.state().entries.find(p => p.idPallet === 1)!.idPosicion, 51);
  assert.deepEqual(mock.state().entries.filter(p => p.pallet.estado === 'EN_CAMION').map(p => [p.idPallet, p.idPosicion]), staleBefore);
  assert.equal(mock.state().movements.length, 2);
});
test('reorganización inválida revierte todo; cambios concurrentes y permisos se rechazan', async () => {
  const mock = database(); const before = structuredClone(mock.state());
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }, { id: 2, posicion: loc(0) }] }, mock.db), /zona/);
  assert.deepEqual(mock.state(), before);
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }], expected: [] }, mock.db), /cambió/);
  mock.actor(true, 'Ayudante');
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }] }, mock.db), /no tiene permiso/);
  mock.actor(false, 'Jefe de planta');
  await assert.rejects(palletOperation(5, { kind: 'dispatch', id: 1, destino: 'Cliente' }, mock.db), /no está activa/);
  assert.deepEqual(mock.state(), before);
});

test('despacho múltiple confirma todas las salidas y compacta la cámara', async () => {
  const mock = database();
  await palletOperation(5, { kind: 'dispatch-many', ids: [1, 3], destino: 'Distribuidora Sur' }, mock.db);
  assert.equal(mock.state().status, 'EN_CAMION');
  assert.deepEqual(mock.state().entries.map(p => p.idPallet), [2]);
  assert.equal(mock.state().entries[0].idPosicion, 31);
  const dispatched = mock.state().movements.filter(m => m.destino);
  assert.deepEqual(dispatched.map(m => m.idPallet), [1, 3]);
  assert.ok(dispatched.every(m => m.destino === 'Distribuidora Sur' && m.idUsuario === 5));
});
test('despacho múltiple inválido no guarda salidas parciales', async () => {
  for (const ids of [[1, 999], [1, 1], []]) {
    const mock = database(); const before = structuredClone(mock.state());
    await assert.rejects(palletOperation(5, { kind: 'dispatch-many', ids, destino: 'Cliente' }, mock.db), /No se despachó/);
    assert.deepEqual(mock.state(), before);
  }
});

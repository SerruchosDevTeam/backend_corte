import assert from 'node:assert/strict';
import { test } from 'node:test';
import { palletOperation } from '../src/services/pallet-operations.service';

function database() {
  const positions = [3, 4, 5].flatMap(col => [1, 2, 3, 4].map(nivel => ({ idPosicion: col * 10 + nivel, fila: 'A', columna: String(col + 1), nivel, idBodega: 1 })));
  const make = (id: number, pos: number) => ({ idPallet: id, idPosicion: pos, cantidad: 12, pallet: { estado: 'EN_CAMARA', tipoEnvase: { nombreEnvase: 'Barril Euro' } }, posicion: positions.find(p => p.idPosicion === pos)! });
  let state = { entries: [make(1, 31), make(2, 32), make(3, 41)], movements: [] as any[], status: 'EN_CAMARA' };
  let active = true; let role = 'Jefe de planta'; let parametros: { clave: string; valor: string }[] = [];
  const db = { $transaction: async (callback: any, options: any) => {
    assert.equal(options.isolationLevel, 'Serializable');
    const draft = structuredClone(state);
    const result = await callback({
      usuario: { findUnique: async () => ({ estado: active, tipoUsuario: { nombreTipo: role } }) },
      bodega: { findFirst: async () => ({ idBodega: 1 }) },
      posicion: { findMany: async () => positions },
      parametro: { findMany: async ({ where }: any) => parametros.filter(p => where.clave.in.includes(p.clave)) },
      palletPosicion: {
        findMany: async () => structuredClone(draft.entries),
        delete: async ({ where }: any) => { draft.entries = draft.entries.filter(e => e.idPallet !== where.idPallet); },
        update: async ({ where, data }: any) => { const entry = draft.entries.find(e => e.idPallet === where.idPallet)!; entry.idPosicion = data.idPosicion; entry.posicion = positions.find(p => p.idPosicion === data.idPosicion)!; },
      },
      pallet: { update: async ({ data }: any) => { draft.status = data.estado; } },
      movimiento: { create: async ({ data }: any) => { draft.movements.push(data); } },
      notaCalidad: { create: async () => {} },
    });
    state = draft; return result;
  } } as any;
  return { db, state: () => state, actor: (a: boolean, r: string) => { active = a; role = r; }, parametros: (rows: typeof parametros) => { parametros = rows; } };
}
const loc = (col: number, nivel = 1) => ({ row: 0, col, nivel });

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
test('reorganización inválida revierte todo; cambios concurrentes y permisos se rechazan', async () => {
  const mock = database(); const before = structuredClone(mock.state());
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }, { id: 2, posicion: loc(0) }] }, mock.db), /zona/);
  assert.deepEqual(mock.state(), before);
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }], expected: [] }, mock.db), /cambió/);
  mock.actor(true, 'Ayudante');
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4) }] }, mock.db), /Solo el jefe/);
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

test('reorganización respeta los niveles por torre configurados (US-15)', async () => {
  const mock = database();
  mock.parametros([{ clave: 'MAX_NIVELES_BARRIL', valor: '1' }]);
  // A5 ya tiene un pallet: con 1 nivel por torre no se puede apilar otro encima.
  await assert.rejects(palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4, 2) }] }, mock.db), /llena/);
  mock.parametros([]);
  await palletOperation(5, { kind: 'move', moves: [{ id: 1, posicion: loc(4, 2) }] }, mock.db);
  assert.equal(mock.state().entries.find(p => p.idPallet === 1)!.idPosicion, 42);
});

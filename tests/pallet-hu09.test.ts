import assert from 'node:assert/strict';
import { test } from 'node:test';
import { palletEditSchema } from '../src/schemas/pallet-edit.schema';
import { getPalletEdit } from '../src/services/pallet-edit.service';
import { eliminarPalletPatio } from '../src/services/pallet-patio.service';

const input = { revision: 'a'.repeat(64), revisionLote: 'b'.repeat(64), alcance: 'pallet',
  idCerveza: 1, idEnvase: 2, cantidad: 30, fechaEnvasado: '2026-01-02', notas: [] };

test('HU-09: la edición acepta solo los campos acordados y notas existentes', () => {
  assert.ok(palletEditSchema.safeParse(input).success);
  for (const changes of [
    { id: 10 }, { idLote: 4 }, { estado: 'PATIO' }, { posicion: {} },
    { nota: 'No se agregan notas desde edición' }, { cantidad: 0 }, { cantidad: 61 },
    { fechaEnvasado: '2999-01-01' },
    { notas: [{ idNota: 1, idPallet: 10, contenidoOriginal: 'Antes', contenido: '' }] },
  ]) assert.equal(palletEditSchema.safeParse({ ...input, ...changes }).success, false);
});

test('HU-09: el formulario rechaza pallets fuera de Patio y cuentas sin permiso', async () => {
  const actor = { estado: true, tipoUsuario: { nombreTipo: 'Operario' } };
  const pallet = { estado: 'PATIO', posicionActual: { posicion: { bodega: { tipo: 'PATIO' } } } };
  const client = { $transaction: async (fn: any) => fn({
    usuario: { findUnique: async () => actor }, pallet: { findUnique: async () => pallet },
  }) } as any;
  await assert.rejects(getPalletEdit(1, 10, client), (error: any) => error.status === 403);
  actor.tipoUsuario.nombreTipo = 'Jefe de planta';
  pallet.estado = 'ELIMINADO';
  await assert.rejects(getPalletEdit(1, 10, client), (error: any) => error.status === 409);
  pallet.estado = 'EN_CAMARA';
  await assert.rejects(getPalletEdit(1, 10, client), (error: any) => error.status === 409);
});

test('HU-09: anular conserva las relaciones y registra la salida del inventario', async () => {
  const writes: unknown[] = [];
  const pallet = { estado: 'PATIO', idPallet: 10, idEnvase: 2, cantidadProductos: 24,
    lote: { codigoLote: '26-100' }, posicionActual: { idPosicion: 8, cantidad: 24, posicion: { bodega: { tipo: 'PATIO' } } } };
  const tx = {
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } }) },
    pallet: { findUnique: async () => pallet, update: async (args: unknown) => { writes.push(args); pallet.estado = 'ELIMINADO'; } },
    auditoria: { create: async (args: unknown) => { writes.push(args); } },
    movimiento: { create: async (args: unknown) => { writes.push(args); } },
  };
  const client = { $transaction: async (fn: any) => fn(tx) } as any;
  assert.deepEqual(await eliminarPalletPatio(3, 10, client), { eliminado: true, estado: 'ELIMINADO' });
  assert.deepEqual(writes[0], { where: { idPallet: 10 }, data: { estado: 'ELIMINADO' } });
  assert.equal((writes[1] as any).data.accion, 'ELIMINAR_PATIO');
  assert.equal((writes[2] as any).data.destino, 'Eliminado en Patio');
  await assert.rejects(eliminarPalletPatio(3, 10, client), (error: any) => error.status === 409);
  assert.equal(writes.length, 3);
});

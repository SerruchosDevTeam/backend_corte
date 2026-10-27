import assert from 'node:assert/strict';
import { test } from 'node:test';
import { devolverAPatio, eliminarPalletPatio } from '../src/services/pallet-patio.service';

test('HU-12: las acciones de Patio rechazan cuentas sin permisos antes de modificar pallets', async () => {
  let reads = 0;
  const actor = { estado: true, tipoUsuario: { nombreTipo: 'Ayudante' } };
  const client = { $transaction: async (fn: any) => fn({
    usuario: { findUnique: async () => actor },
    pallet: { findUnique: async () => { reads++; } },
  }) } as any;
  await assert.rejects(devolverAPatio(1, 10, client), (e: any) => e.status === 403);
  await assert.rejects(eliminarPalletPatio(1, 10, client), (e: any) => e.status === 403);
  actor.estado = false;
  await assert.rejects(devolverAPatio(1, 10, client), (e: any) => e.status === 403);
  assert.equal(reads, 0);
});

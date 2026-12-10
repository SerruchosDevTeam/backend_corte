import assert from 'node:assert/strict';
import { test } from 'node:test';
import { palletEditSchema } from '../src/schemas/pallet-edit.schema';
import { editPallet, getPalletEdit } from '../src/services/pallet-edit.service';
import { canManagePallets, canEditPallets } from '../src/services/pallet-permissions.service';

const input = { revision: 'a'.repeat(64), revisionLote: 'b'.repeat(64), alcance: 'pallet', idCerveza: 1, idEnvase: 2, cantidad: 30,
  fechaEnvasado: '2026-01-02', nota: '' };

test('HU-12: IDs, estado y ubicación están protegidos; valida fechas y cantidades', async () => {
  assert.ok(palletEditSchema.safeParse(input).success);
  assert.ok(palletEditSchema.safeParse({ ...input, fechaEnvasado: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date()) }).success);
  for (const changes of [
    { id: 10 }, { idLote: 4 }, { codigoLote: 'CAMBIADO' }, { estado: 'EN_CAMION' }, { posicion: {} },
    { idCerveza: 0 }, { alcance: 'otro' }, { revisionLote: 'inválida' }, { fechaIngreso: '2026-01-01' },
    { cantidad: 0 }, { cantidad: 1.5 }, { idEnvase: 0 },
    { fechaEnvasado: '2026-02-30' }, { fechaEnvasado: '2999-01-01' },
    { fechaVencimiento: '2030-01-01' }, { nota: 'a'.repeat(1001) },
  ]) await assert.rejects(editPallet(1, 10, { ...input, ...changes }, {} as any), (e: any) => e.status === 400);
});

test('HU-12: permisos reales y bloqueo de pallets que ya salieron', async () => {
  for (const role of ['Jefe de planta', 'Calidad', 'Encargado']) assert.ok(canManagePallets(role));
  // CA-14: Encargado puede reorganizar pero no editar ni eliminar.
  for (const role of ['Jefe de planta', 'Encargado de calidad', 'Calidad']) assert.ok(canEditPallets(role), role);
  for (const role of ['Encargado', 'Ayudante', 'Operario', 'Personal de reparto']) assert.equal(canEditPallets(role), false, role);
  for (const role of ['Ayudante', 'Operario', 'Personal de reparto']) assert.equal(canManagePallets(role), false);
  const actor = { estado: true, tipoUsuario: { nombreTipo: 'Ayudante' } };
  const tx = { usuario: { findUnique: async () => actor }, pallet: { findUnique: async () => ({ estado: 'EN_CAMION' }) } };
  const client = { $transaction: async (fn: any) => fn(tx) } as any;
  await assert.rejects(getPalletEdit(1, 10, client), (e: any) => e.status === 403);
  actor.tipoUsuario.nombreTipo = 'Calidad';
  await assert.rejects(getPalletEdit(1, 10, client), (e: any) => e.status === 409);
  actor.estado = false;
  await assert.rejects(getPalletEdit(1, 10, client), (e: any) => e.status === 403);
});

test('HU-09 CA-03/CA-07: el esquema no fija un tope de 60; el máximo lo pone el envase', () => {
  assert.ok(palletEditSchema.safeParse({ ...input, cantidad: 72 }).success);
  assert.ok(!palletEditSchema.safeParse({ ...input, cantidad: 0 }).success);
  assert.ok(!palletEditSchema.safeParse({ ...input, cantidad: 1.5 }).success);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { palletEditSchema } from '../src/schemas/pallet-edit.schema';
import { editPallet, getPalletEdit } from '../src/services/pallet-edit.service';
import { palletPermissions } from '../src/services/pallet-permissions.service';

const input = { revision: 'a'.repeat(64), revisionLote: 'b'.repeat(64), alcance: 'pallet', idCerveza: 1, idEnvase: 2, cantidad: 30,
  fechaEnvasado: '2026-01-02', nota: '' };

test('HU-12: IDs, estado y ubicación están protegidos; valida fechas y cantidades', async () => {
  assert.ok(palletEditSchema.safeParse(input).success);
  assert.ok(palletEditSchema.safeParse({ ...input, fechaEnvasado: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date()) }).success);
  for (const changes of [
    { id: 10 }, { idLote: 4 }, { codigoLote: 'CAMBIADO' }, { estado: 'EN_CAMION' }, { posicion: {} },
    { idCerveza: 0 }, { alcance: 'otro' }, { revisionLote: 'inválida' }, { fechaIngreso: '2026-01-01' },
    { cantidad: 0 }, { cantidad: 61 }, { cantidad: 1.5 }, { idEnvase: 0 },
    { fechaEnvasado: '2026-02-30' }, { fechaEnvasado: '2999-01-01' },
    { fechaVencimiento: '2030-01-01' }, { nota: 'a'.repeat(2001) },
  ]) await assert.rejects(editPallet(1, 10, { ...input, ...changes }, {} as any), (e: any) => e.status === 400);
});

test('los permisos dependen de lo configurado para el cargo, no de su nombre', async () => {
  const permisos = (nombres: string[]) => nombres.map(nombrePermiso => ({ permiso: { nombrePermiso } }));
  const leer = (nombreTipo: string, nombres: string[]) => palletPermissions(1, { usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo, permisos: permisos(nombres) } }) } } as any);
  assert.deepEqual(await leer('Personal de reparto', ['pallets.editar', 'pallets.reorganizar']), { editar: true, reorganizar: true });
  assert.deepEqual(await leer('Jefe de planta', ['pallets.editar']), { editar: true, reorganizar: false });
  assert.deepEqual(await leer('Calidad', []), { editar: false, reorganizar: false });
});

test('HU-12: permisos reales y bloqueo de pallets que ya salieron', async () => {
  const actor: any = { estado: true, tipoUsuario: { permisos: [] } };
  const tx = { usuario: { findUnique: async () => actor }, pallet: { findUnique: async () => ({ estado: 'EN_CAMION' }) } };
  const client = { $transaction: async (fn: any) => fn(tx) } as any;
  await assert.rejects(getPalletEdit(1, 10, client), (e: any) => e.status === 403);
  actor.tipoUsuario.permisos = [{ permiso: { nombrePermiso: 'pallets.editar' } }];
  await assert.rejects(getPalletEdit(1, 10, client), (e: any) => e.status === 409);
  actor.estado = false;
  await assert.rejects(getPalletEdit(1, 10, client), (e: any) => e.status === 403);
});

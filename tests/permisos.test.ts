import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { updatePermiso } from '../src/controllers/config.controller';
import { rolDeTipo } from '../src/services/auth.service';
import { setPermiso } from '../src/services/config.service';
import { PERMISO_EDITAR, PERMISO_REORGANIZAR } from '../src/services/pallet-permissions.service';
import { asegurarPermisos } from '../prisma/permisos';

function memoria(cargos: number[]) {
  const permisos = new Map<string, Set<number>>();
  const db = {
    tipoUsuario: { findMany: async () => cargos.map(idTipoUsuario => ({ idTipoUsuario })) },
    permiso: {
      findUnique: async ({ where }: any) => permisos.get(where.nombrePermiso) ?? null,
      create: async ({ data }: any) => { permisos.set(data.nombrePermiso, new Set(data.tiposUsuarios.create.map((c: any) => c.idTipoUsuario))); },
    },
  } as any;
  return { db, permisos };
}

test('un permiso nuevo se concede a todos los cargos y coincide con el que valida el backend', async () => {
  const { db, permisos } = memoria([1, 2, 3]);
  assert.equal(await asegurarPermisos(db), 2);
  assert.deepEqual([...permisos.keys()].sort(), [PERMISO_EDITAR, PERMISO_REORGANIZAR].sort());
  for (const cargos of permisos.values()) assert.deepEqual([...cargos], [1, 2, 3]);
});

test('reiniciar no reactiva un permiso que el jefe de planta desactivó', async () => {
  const { db, permisos } = memoria([1, 2]);
  await asegurarPermisos(db);
  permisos.get(PERMISO_REORGANIZAR)!.delete(2);
  assert.equal(await asegurarPermisos(db), 0);
  assert.deepEqual([...permisos.get(PERMISO_REORGANIZAR)!], [1]);
});

test('un cargo desconocido no recibe acceso de administrador', () => {
  assert.equal(rolDeTipo('Cargo nuevo'), 'OPERARIO');
  assert.equal(rolDeTipo('Jefe de planta'), 'JEFE_PLANTA');
});

test('activar y desactivar un permiso solo cambia ese cargo', async () => {
  const originals = { cargo: prisma.tipoUsuario.findUnique, permiso: prisma.permiso.findUnique, upsert: prisma.tipoUsuarioPermiso.upsert, remove: prisma.tipoUsuarioPermiso.deleteMany };
  const calls: any[] = [];
  try {
    prisma.tipoUsuario.findUnique = (async () => ({ idTipoUsuario: 2 })) as any;
    prisma.permiso.findUnique = (async () => ({ idPermiso: 7 })) as any;
    prisma.tipoUsuarioPermiso.upsert = (async (args: any) => { calls.push(['upsert', args.create]); }) as any;
    prisma.tipoUsuarioPermiso.deleteMany = (async (args: any) => { calls.push(['delete', args.where]); }) as any;
    assert.deepEqual(await setPermiso(2, 7, true), { idTipoUsuario: 2, idPermiso: 7, activo: true });
    await setPermiso(2, 7, false);
    assert.deepEqual(calls, [['upsert', { idTipoUsuario: 2, idPermiso: 7 }], ['delete', { idTipoUsuario: 2, idPermiso: 7 }]]);
    prisma.permiso.findUnique = (async () => null) as any;
    await assert.rejects(setPermiso(2, 99, true), (e: any) => e.status === 404);
  } finally {
    prisma.tipoUsuario.findUnique = originals.cargo; prisma.permiso.findUnique = originals.permiso;
    prisma.tipoUsuarioPermiso.upsert = originals.upsert; prisma.tipoUsuarioPermiso.deleteMany = originals.remove;
    await prisma.$disconnect();
  }
});

test('la ruta rechaza identificadores y cuerpos inválidos', async () => {
  for (const [params, body] of [
    [{ idTipoUsuario: 'x', idPermiso: '1' }, { activo: true }],
    [{ idTipoUsuario: '1', idPermiso: '0' }, { activo: true }],
    [{ idTipoUsuario: '1', idPermiso: '1' }, { activo: 'si' }],
    [{ idTipoUsuario: '1', idPermiso: '1' }, { activo: true, extra: 1 }],
  ] as const) {
    let code = 0;
    const res: any = { status(c: number) { code = c; return this; }, json() { return this; } };
    await updatePermiso({ params, body } as any, res, () => assert.fail('No debe continuar'));
    assert.equal(code, 400);
  }
});

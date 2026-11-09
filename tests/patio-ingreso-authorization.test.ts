import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { canRegisterPatioIngreso } from '../src/services/authorization.service';

test('solo un Jefe de planta activo puede registrar ingresos en Patio', async () => {
  const actor = { estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } };
  const db = {
    usuario: { findUnique: async () => actor },
  } as unknown as typeof prisma;

  assert.equal(await canRegisterPatioIngreso(7, db), true);
  actor.tipoUsuario.nombreTipo = 'Calidad';
  assert.equal(await canRegisterPatioIngreso(7, db), false);
  actor.tipoUsuario.nombreTipo = 'Jefe de planta';
  actor.estado = false;
  assert.equal(await canRegisterPatioIngreso(7, db), false);
});

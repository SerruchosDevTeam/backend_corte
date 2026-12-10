import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { canRegisterPatioIngreso } from '../src/services/authorization.service';

const dbCon = (actor: unknown) => ({
  usuario: { findUnique: async () => actor },
}) as unknown as typeof prisma;

test('HU09-CP-02: cualquier cargo activo puede registrar ingresos en Patio', async () => {
  for (const nombreTipo of ['Jefe de planta', 'Calidad', 'Encargado', 'Personal de reparto', 'Ayudante', 'Operario']) {
    assert.equal(await canRegisterPatioIngreso(7, dbCon({ estado: true, tipoUsuario: { nombreTipo } })), true, nombreTipo);
  }
});

test('una cuenta inactiva o inexistente no puede registrar ingresos en Patio', async () => {
  assert.equal(await canRegisterPatioIngreso(7, dbCon({ estado: false, tipoUsuario: { nombreTipo: 'Jefe de planta' } })), false);
  assert.equal(await canRegisterPatioIngreso(7, dbCon(null)), false);
});

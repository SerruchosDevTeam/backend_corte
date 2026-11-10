import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editarNotasCalidad } from '../src/services/nota-edicion.service';

const cambio = { idNota: 4, idPallet: 10, contenidoOriginal: 'Antes', contenido: 'Después' };

test('edita una nota existente y conserva su identidad, pallet y autor', async () => {
  const calls: unknown[] = [];
  const db = { auditoria: { create: async (entry: unknown) => { calls.push(entry); } }, notaCalidad: {
    findUnique: async () => ({ idPallet: 10, contenido: 'Antes' }),
    updateMany: async (input: unknown) => { calls.push(input); return { count: 1 }; },
  } } as any;
  await editarNotasCalidad(db, 7, [10], [cambio]);
  assert.deepEqual(calls[0], { where: { idNota: 4, idPallet: 10, contenido: 'Antes' }, data: { contenido: 'Después' } });
  assert.deepEqual((calls[1] as any).data.idUsuario, 7);
  assert.deepEqual((calls[1] as any).data.idEntidad, 4);
});

test('rechaza notas de otro pallet y cambios concurrentes', async () => {
  let writes = 0;
  const db = { notaCalidad: {
    findUnique: async () => ({ idPallet: 10, contenido: 'Antes' }),
    updateMany: async () => { writes++; return { count: 0 }; },
  } } as any;
  await assert.rejects(editarNotasCalidad(db, 7, [11], [cambio]), (error: any) => error.status === 400);
  assert.equal(writes, 0);
  await assert.rejects(editarNotasCalidad(db, 7, [10], [cambio]), (error: any) => error.status === 409);
  assert.equal(writes, 1);
  const changed = { notaCalidad: { findUnique: async () => ({ idPallet: 10, contenido: 'Editada por otra persona' }),
    updateMany: async () => { throw new Error('No debe escribir una nota desactualizada'); } } } as any;
  await assert.rejects(editarNotasCalidad(changed, 7, [10], [cambio]), (error: any) => error.status === 409);
});

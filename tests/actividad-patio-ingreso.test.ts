import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listActividad } from '../src/services/actividad.service';

test('historial: muestra cada nuevo pallet de Patio como ingreso', async () => {
  const fechaHora = new Date('2026-11-04T15:30:00.000Z');
  const db = {
    movimiento: { findMany: async () => [] },
    auditoria: { findMany: async () => [
      { idLog: 11, idEntidad: 201, fechaHora, usuario: { nombre: 'Ana', apellidoPaterno: 'Rojas' },
        detalle: JSON.stringify({ lote: '26-501', estilo: 'Stout', envase: 'Barril Euro', cantidad: 32 }) },
      { idLog: 12, idEntidad: 202, fechaHora, usuario: { nombre: 'Ana', apellidoPaterno: 'Rojas' },
        detalle: JSON.stringify({ lote: '26-501', estilo: 'Stout', envase: 'Barril Euro', cantidad: 32 }) },
    ] },
  } as any;

  const actividad = await listActividad(db);
  assert.equal(actividad.length, 2);
  assert.deepEqual(actividad.map(item => item.id), ['patio-ingreso-11', 'patio-ingreso-12']);
  assert.ok(actividad.every(item => item.tipo === 'Ingreso' && item.lote === '26-501' &&
    item.cantidad === 32 && item.unidad === 'barriles' && item.usuario === 'Ana Rojas' &&
    item.fechaHora === fechaHora.toISOString()));
});

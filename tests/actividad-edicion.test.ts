import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listActividad } from '../src/services/actividad.service';

test('historial: muestra ediciones y eliminaciones con su detalle y omite la auditoría interna', async () => {
  const fechaHora = new Date('2026-11-09T15:00:00.000Z');
  const usuario = { nombre: 'Marcela', apellidoPaterno: 'Soto' };
  let filtro: any;
  const db = {
    movimiento: { findMany: async () => [] },
    auditoria: { findMany: async (args: any) => { filtro = args.where; return [
      { idLog: 21, idEntidad: 72, accion: 'EDITAR', fechaHora, usuario, detalle: JSON.stringify({
        lote: '26-950', estilo: 'IPA', envase: 'Barril Euro', cantidad: 30, alcance: 'pallet', pallets: 1, nota: true,
        cambios: [{ campo: 'Cantidad', antes: '36', despues: '30' }, { campo: 'Fecha de envase', antes: '2026-11-09', despues: '2026-11-01' }],
      }) },
      { idLog: 22, idEntidad: 88, accion: 'EDITAR', fechaHora, usuario, detalle: JSON.stringify({
        lote: '26-901', estilo: 'IPA', envase: 'Barril Euro', cantidad: 38, alcance: 'lote', pallets: 3, nota: false,
        cambios: [{ campo: 'Cerveza', antes: 'Lager', despues: 'IPA' }],
      }) },
      { idLog: 23, idEntidad: 73, accion: 'ELIMINAR', fechaHora, usuario, detalle: JSON.stringify({
        lote: '26-950', estilo: 'IPA', envase: 'Caja Latas', cantidad: 36, idEnvase: 7, ubicacion: 'Patio',
      }) },
      // Una eliminación guardada antes de este cambio no tenía cerveza ni envase: se omite en vez de mostrarse incompleta.
      { idLog: 24, idEntidad: 74, accion: 'ELIMINAR', fechaHora, usuario, detalle: JSON.stringify({ lote: '26-950', cantidad: 36, idEnvase: 7, ubicacion: 'Patio' }) },
    ]; } },
  } as any;

  const actividad = await listActividad(db);
  assert.deepEqual(filtro.accion, { in: ['INGRESO_PATIO', 'EDITAR', 'ELIMINAR'] });
  assert.deepEqual(actividad.map(item => [item.id, item.tipo]), [
    ['edicion-21', 'Edición'], ['edicion-22', 'Edición'], ['eliminacion-23', 'Eliminación'],
  ]);
  assert.equal(actividad[0].descripcion, 'Corrección de pallet #72 · Cantidad: 36 → 30 · Fecha de envase: 09-11-2026 → 01-11-2026 · Nota de calidad agregada');
  assert.equal(actividad[1].descripcion, 'Corrección de lote completo (3 pallets) · Cerveza: Lager → IPA');
  assert.equal(actividad[2].descripcion, 'Pallet #73 eliminado de Patio · Caja Latas');
  assert.equal(actividad[2].unidad, 'cajas');
  assert.ok(actividad.every(item => item.usuario === 'Marcela Soto'));
});

test('la baja con movimiento y auditoría aparece una sola vez y no cuenta como despacho', async () => {
  const fechaHora = new Date('2026-11-22T15:00:00Z');
  const usuario = { nombre: 'Marcela', apellidoPaterno: 'Soto' };
  const db = {
    movimiento: { findMany: async () => [{
      idMovimiento: 10, idPallet: 145, idPosicionOrigen: 8, idPosicionDestino: null,
      destino: 'Eliminado de Patio', fechaMovimiento: fechaHora, cantidad: 32, usuario,
      pallet: { lote: { codigoLote: '26-667', tipoCerveza: { nombreCerveza: 'Stout' } } },
    }] },
    auditoria: { findMany: async () => [{ idLog: 99, idEntidad: 145, accion: 'ELIMINAR', fechaHora, usuario,
      detalle: JSON.stringify({ lote: '26-667', estilo: 'Stout', envase: 'Barril', cantidad: 32 }),
    }] },
  } as any;
  const actividad = await listActividad(db);
  assert.equal(actividad.length, 1);
  assert.equal(actividad[0].tipo, 'Eliminación');
  assert.equal(actividad[0].cantidad, 32);
  assert.match(actividad[0].descripcion, /#145 marcado como Eliminado/);
});

test('HU-18: devolver a Patio aparece como Movimiento (traspaso) y no como Despacho', async () => {
  const fechaHora = new Date('2026-12-10T18:00:00Z');
  const usuario = { nombre: 'Marcela', apellidoPaterno: 'Soto' };
  const db = {
    movimiento: { findMany: async () => [{
      idMovimiento: 20, idPallet: 50, idPosicionOrigen: 101, idPosicionDestino: 900,
      destino: 'Patio', fechaMovimiento: fechaHora, cantidad: 16, usuario,
      posicionOrigen: { espacioFisico: null, fila: 'A', columna: '5', nivel: 1, bodega: { nombre: 'Bodega 1', tipo: 'CAMARA_FRIO_1' } },
      posicionDestino: { espacioFisico: null, fila: 'P', columna: '1', nivel: 1, bodega: { nombre: 'El Patio', tipo: 'PATIO' } },
      pallet: { lote: { codigoLote: '26-005', tipoCerveza: { nombreCerveza: 'Lager' } } },
    }] },
    auditoria: { findMany: async () => [] },
  } as any;
  const actividad = await listActividad(db);
  assert.equal(actividad.length, 1);
  assert.equal(actividad[0].tipo, 'Movimiento');
  assert.equal(actividad[0].descripcion, 'Traspaso desde A5 · Nivel 1 hacia Patio');
});

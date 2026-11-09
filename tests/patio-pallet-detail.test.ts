import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPatioPalletDetail, getWarehousePalletDetail } from '../src/services/warehouse-inventory.service';

function fixture(id: number, tipo = 'PATIO') {
  return {
    idPallet: id, cantidadProductos: 32, estado: 'PATIO',
    fechaIngreso: new Date('2026-10-20'), fechaVencimiento: new Date('2027-02-17'),
    lote: { codigoLote: '26-942', fechaProducida: new Date('2026-10-20'), tipoCerveza: { nombreCerveza: 'Stout' } },
    tipoEnvase: { nombreEnvase: 'Barril Euro' },
    posicionActual: { cantidad: 32, posicion: { fila: 'A', columna: 1, nivel: 1, bodega: { tipo, nombre: 'Patio' } } },
    notasCalidad: [{ idNota: id, contenido: `Nota del pallet ${id}`, fecha: new Date('2026-10-21'), usuario: { nombre: 'Ana', apellidoPaterno: 'Pérez' } }],
  };
}

test('detalles de Patio muestran solo las notas del pallet seleccionado, aunque comparta lote', async () => {
  const db = {
    usuario: { findUnique: async () => ({ estado: true }) },
    auditoria: { findMany: async () => [] },
    pallet: { findUnique: async ({ where }: { where: { idPallet: number } }) => fixture(where.idPallet) },
  } as any;
  const primero = await getPatioPalletDetail(7, 109, db);
  const segundo = await getPatioPalletDetail(7, 110, db);
  assert.equal(primero.lote, segundo.lote);
  assert.equal(primero.id, 109);
  assert.deepEqual(primero.notas.map(nota => nota.contenido), ['Nota del pallet 109']);
  assert.deepEqual(segundo.notas.map(nota => nota.contenido), ['Nota del pallet 110']);
});

test('detalles de Patio rechazan un pallet de otra ubicación y una cuenta inactiva', async () => {
  const db = {
    usuario: { findUnique: async () => ({ estado: true }) },
    auditoria: { findMany: async () => [] },
    pallet: { findUnique: async () => fixture(109, 'CAMARA_FRIO_1') },
  } as any;
  await assert.rejects(getPatioPalletDetail(7, 109, db), (error: any) => error.status === 404);
  db.usuario.findUnique = async () => ({ estado: false });
  await assert.rejects(getPatioPalletDetail(7, 109, db), (error: any) => error.status === 403);
});

test('detalles de Bodega 2 muestran notas propias y rechazan un pallet de otra ubicación', async () => {
  const db = {
    usuario: { findUnique: async () => ({ estado: true }) },
    auditoria: { findMany: async () => [{ idEntidad: 42, detalle: '2026-10-18' }] },
    pallet: { findUnique: async () => fixture(42, 'CAMARA_FRIO_2') },
  } as any;
  const detail = await getWarehousePalletDetail(7, 42, 'CAMARA_FRIO_2', db);
  assert.equal(detail.id, 42);
  assert.equal(detail.fechaEnvasado, '2026-10-18T00:00:00.000Z');
  assert.deepEqual(detail.notas.map(n => n.contenido), ['Nota del pallet 42']);
  await assert.rejects(getWarehousePalletDetail(7, 42, 'PATIO', db), (error: any) => error.status === 404);
});

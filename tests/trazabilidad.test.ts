import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTrazabilidadPallet } from '../src/services/actividad.service';

const movimiento = (idMovimiento: number, datos: object) => ({
  idMovimiento, cantidad: 10, destino: null, idPosicionOrigen: null,
  fechaMovimiento: new Date('2026-10-20T12:00:00Z'),
  usuario: { nombre: 'Ana', apellidoPaterno: 'Rojas' },
  pallet: { lote: { codigoLote: 'QA-S2-08-A', tipoCerveza: { nombreCerveza: 'IPA' } } },
  posicionOrigen: null, posicionDestino: { espacioFisico: 'A1' },
  ...datos,
});

test('HU08-CP-01: devuelve historial del pallet y pallets del lote, incluso despachados', async () => {
  let filtroMovimientos: any; let filtroLote: any;
  const db = {
    pallet: {
      findUnique: async () => ({ idLote: 7 }),
      findMany: async ({ where }: any) => { filtroLote = where; return [
        { idPallet: 1, estado: 'EN_CAMARA', cantidadProductos: 10, posicionActual: { posicion: { espacioFisico: 'A1' } } },
        { idPallet: 2, estado: 'ENTREGADO', cantidadProductos: 0, posicionActual: null },
      ]; },
    },
    movimiento: {
      findMany: async ({ where }: any) => { filtroMovimientos = where; return [
        movimiento(3, { destino: 'Bar Centro' }),
        movimiento(2, { idPosicionOrigen: 1, posicionOrigen: { espacioFisico: 'A1' }, posicionDestino: { espacioFisico: 'B2' } }),
        movimiento(1, {}),
      ];
      },  // nuevo: el pallet no tiene ediciones
    },
    auditoria: { findMany: async () => [] },
  } as any;

  const resultado = await getTrazabilidadPallet(1, db);

  assert.deepEqual(filtroMovimientos, { idPallet: 1 });
  assert.deepEqual(filtroLote, { idLote: 7 });
  assert.deepEqual(resultado?.movimientos.map(m => m.tipo), ['Despacho', 'Movimiento', 'Ingreso']);
  assert.equal(resultado?.movimientos[1].descripcion, 'Movimiento desde A1 hacia B2');
  assert.equal(resultado?.movimientos[0].usuario, 'Ana Rojas');
  assert.deepEqual(resultado?.palletsLote, [
    { id: '1', estado: 'En Cámara', cantidad: 10, posicion: 'A1' },
    { id: '2', estado: 'Entregado', cantidad: 0, posicion: null },
  ]);
});

test('HU08-CP-01: un pallet inexistente no devuelve trazabilidad', async () => {
  const db = { pallet: { findUnique: async () => null } } as any;
  assert.equal(await getTrazabilidadPallet(99, db), null);
});

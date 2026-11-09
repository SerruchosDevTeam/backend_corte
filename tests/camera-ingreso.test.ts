import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPallet } from '../src/services/pallet.service';

const ACTOR = 1;

test('Cámara: un lote conserva su cerveza y admite pallets con envases distintos', async () => {
  const lotes = new Map<string, { idLote: number; idCerveza: number; fechaProducida: Date }>();
  const pallets: { idPallet: number; idLote: number; idEnvase: number; fechaVencimiento: Date; cantidadProductos: number }[] = [];
  const ubicaciones: { idPallet: number; idPosicion: number }[] = [];
  const tx = {
    lote: { upsert: async ({ where, create }: any) => {
      const existente = lotes.get(where.codigoLote);
      if (existente) return existente;
      const nuevo = { idLote: lotes.size + 1, idCerveza: create.idCerveza, fechaProducida: create.fechaProducida };
      lotes.set(where.codigoLote, nuevo);
      return nuevo;
    } },
    pallet: { create: async ({ data }: any) => {
      const pallet = { idPallet: pallets.length + 1, ...data,
        idLote: data.lote.connect.idLote, idEnvase: data.tipoEnvase.connect.idEnvase };
      pallets.push(pallet);
      return pallet;
    } },
    palletPosicion: {
      findMany: async () => [],
      create: async ({ data }: any) => { ubicaciones.push(data); },
    },
    usuario: { findUnique: async () => ({ estado: true }) },
    bodega: { findFirst: async () => ({ idBodega: 3 }) },
    posicion: { findMany: async ({ where }: any) => [{ idPosicion: where.columna === '1' ? 9 : 10, nivel: 1 }] },
    movimiento: { createMany: async () => ({ count: 1 }) },
  };
  const db = {
    tipoCerveza: { findMany: async () => [
      { idCerveza: 1, nombreCerveza: 'IPA', vidaUtil: 120 },
      { idCerveza: 2, nombreCerveza: 'Stout', vidaUtil: 90 },
    ] },
    tipoEnvase: { findMany: async () => [
      { idEnvase: 7, nombreEnvase: 'Caja Latas' },
      { idEnvase: 8, nombreEnvase: 'Barril Euro' },
    ] },
    $transaction: async (callback: any) => callback(tx),
  } as any;
  const input = { cantidadCajas: 12, codigoLoteNuevo: '  26-501  ',
    fechaProducida: '2026-01-01T00:00:00.000Z', estilo: 'IPA',
    envase: 'Lata', posicion: { row: 0, col: 0, nivel: 1 } };
  const primero = await createPallet(input, ACTOR, db);
  const segundo = await createPallet({ ...input, cantidadCajas: 20, envase: 'Barril', posicion: { row: 0, col: 4, nivel: 1 },
    fechaProducida: '2026-03-01T00:00:00.000Z' }, ACTOR, db);
  assert.notEqual(primero.idPallet, segundo.idPallet);
  assert.equal(primero.idLote, segundo.idLote);
  assert.equal(lotes.size, 1);
  assert.equal(lotes.get('26-501')?.fechaProducida.toISOString(), input.fechaProducida);
  assert.equal(primero.fechaVencimiento.toISOString(), segundo.fechaVencimiento.toISOString());
  assert.deepEqual(pallets.map(pallet => pallet.cantidadProductos), [12, 20]);
  assert.deepEqual(pallets.map(pallet => pallet.idEnvase), [7, 8]);
  assert.equal(ubicaciones.length, 2);
  await assert.rejects(createPallet({ ...input, estilo: 'Stout' }, ACTOR, db),
    (error: any) => error.status === 409 && /cerveza/.test(error.message));
  assert.equal(pallets.length, 2);
});

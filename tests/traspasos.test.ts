import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planificarPalletsDesdeBodega2 } from '../src/lib/traspasos-armado';
import {
  traspasarCamaraAPatio,
  traspasarDesdeBodega2,
  traspasarHaciaBodega2,
  traspasarPatioACamara,
} from '../src/services/traspasos.service';

const makeTxClient = (tx: Record<string, any>) => ({ $transaction: async (fn: any) => fn(tx) }) as any;

test('HU-18 CA-07/CA-08: planificarPalletsDesdeBodega2 arma pallets de máx. 72 sin mezclar lotes', () => {
  // Ejemplo oficial de la tarjeta: 105 cajas → 1 pallet de 72 y 1 pallet de 33
  assert.deepEqual(planificarPalletsDesdeBodega2([{ idLote: 16, cantidadCajas: 105 }], 72), [
    { idLote: 16, cantidadCajas: 72 },
    { idLote: 16, cantidadCajas: 33 },
  ]);
  // Múltiplo exacto
  assert.deepEqual(planificarPalletsDesdeBodega2([{ idLote: 16, cantidadCajas: 144 }], 72), [
    { idLote: 16, cantidadCajas: 72 },
    { idLote: 16, cantidadCajas: 72 },
  ]);
  // Dos lotes: nunca se mezclan en un mismo pallet
  assert.deepEqual(
    planificarPalletsDesdeBodega2(
      [
        { idLote: 16, cantidadCajas: 105 },
        { idLote: 20, cantidadCajas: 40 },
      ],
      72,
    ),
    [
      { idLote: 16, cantidadCajas: 72 },
      { idLote: 16, cantidadCajas: 33 },
      { idLote: 20, cantidadCajas: 40 },
    ],
  );
});

test('HU-18 CA-05: los 4 endpoints de traspasos rechazan con 403 a Ayudante y Personal de reparto', async () => {
  for (const role of ['Ayudante', 'Personal de reparto']) {
    const client = makeTxClient({
      usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: role } }) },
    });
    await assert.rejects(
      traspasarPatioACamara(2, { items: [{ idPallet: 1, posicion: { row: 0, col: 0, nivel: 1 } }] }, client),
      (e: any) => e.status === 403,
    );
    await assert.rejects(
      traspasarCamaraAPatio(2, { palletIds: [1] }, client),
      (e: any) => e.status === 403,
    );
    await assert.rejects(
      traspasarHaciaBodega2(2, { origen: 'PATIO', palletIds: [1] }, client),
      (e: any) => e.status === 403,
    );
    await assert.rejects(
      traspasarDesdeBodega2(2, { destino: 'PATIO', items: [{ idLote: 16, cantidadCajas: 10 }] }, client),
      (e: any) => e.status === 403,
    );
  }
});

test('HU-18 CA-01: traspasar hacia Bodega 2 rechaza barriles y Petainer con 400', async () => {
  const client = makeTxClient({
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Encargado de calidad' } }) },
    bodega: { findFirst: async () => ({ idBodega: 2, nombre: 'Bodega 2', tipo: 'CAMARA_FRIO_2' }) },
    pallet: {
      findUnique: async () => ({
        idPallet: 10,
        idLote: 1,
        estado: 'PATIO',
        lote: { codigoLote: '26-001', tipoCerveza: { nombreCerveza: 'Lager' } },
        tipoEnvase: { nombreEnvase: 'Barril Euro' },
        posicionActual: { idPosicion: 50, cantidad: 16, posicion: { idBodega: 3, fila: 'P', columna: '1', nivel: 1, bodega: { tipo: 'PATIO', nombre: 'El Patio' } } },
      }),
    },
  });

  await assert.rejects(
    traspasarHaciaBodega2(1, { origen: 'PATIO', palletIds: [10] }, client),
    (e: any) => e.status === 400 && /solo cajas de latas/i.test(e.message),
  );
});

test('HU-18 CA-06: traspasar pallet de latas desde Cámara a Bodega 2 lo desarma, suma cajas y registra auditoría', async () => {
  const writes: { upserts: any[]; palletUpdates: any[]; posDeletes: any[]; movs: any[]; audits: any[] } = {
    upserts: [],
    palletUpdates: [],
    posDeletes: [],
    movs: [],
    audits: [],
  };

  const client = makeTxClient({
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } }) },
    bodega: { findFirst: async () => ({ idBodega: 2, nombre: 'Bodega 2', tipo: 'CAMARA_FRIO_2' }) },
    pallet: {
      findUnique: async () => ({
        idPallet: 25,
        idLote: 16,
        estado: 'EN_CAMARA',
        lote: { codigoLote: '26-016', tipoCerveza: { nombreCerveza: 'IPA' } },
        tipoEnvase: { nombreEnvase: 'Caja Latas' },
        posicionActual: {
          idPosicion: 11,
          cantidad: 40,
          posicion: { idBodega: 1, fila: 'A', columna: '1', nivel: 1, bodega: { tipo: 'CAMARA_FRIO_1', nombre: 'Bodega 1' } },
        },
      }),
      update: async (args: any) => { writes.palletUpdates.push(args); },
    },
    stockBodega2: {
      findUnique: async () => ({ idStock: 5, cantidadCajas: 65 }),
      upsert: async (args: any) => { writes.upserts.push(args); },
    },
    palletPosicion: {
      delete: async (args: any) => { writes.posDeletes.push(args); },
      findMany: async () => [],
    },
    movimiento: { create: async ({ data }: any) => { writes.movs.push(data); } },
    auditoria: { create: async ({ data }: any) => { writes.audits.push(data); } },
  });

  const res = await traspasarHaciaBodega2(1, { origen: 'CAMARA_FRIO_1', palletIds: [25] }, client);
  assert.equal(res.desarmados, 1);
  assert.equal(res.totalCajasSumadas, 40);
  assert.equal(res.resumenPorLote[0].stockNuevo, 105);
  assert.equal(writes.upserts[0].update.cantidadCajas, 105);
  assert.equal(writes.palletUpdates[0].data.estado, 'DESARMADO');
  assert.deepEqual(writes.posDeletes[0], { where: { idPallet: 25 } });
  assert.equal(writes.movs[0].destino, 'Bodega 2 (desarmado)');
  assert.equal(writes.audits[0].accion, 'DESARMAR_A_BODEGA_2');
});

test('HU-18 CA-10: traspasar desde Bodega 2 bloquea con 409 si la cantidad supera el stock disponible', async () => {
  const client = makeTxClient({
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } }) },
    bodega: {
      findFirst: async ({ where }: any) =>
        where.tipo === 'CAMARA_FRIO_2'
          ? { idBodega: 2, nombre: 'Bodega 2', tipo: 'CAMARA_FRIO_2' }
          : { idBodega: 3, nombre: 'El Patio', tipo: 'PATIO' },
    },
    tipoEnvase: { findMany: async () => [{ idEnvase: 3, nombreEnvase: 'Caja Latas', cantidadMaxima: 72, activo: true }] },
    stockBodega2: {
      findUnique: async () => ({
        idStock: 10,
        cantidadCajas: 105,
        lote: { idLote: 16, codigoLote: '26-016', fechaProducida: new Date('2026-12-01'), tipoCerveza: { nombreCerveza: 'IPA', vidaUtil: 60 } },
      }),
    },
  });

  await assert.rejects(
    traspasarDesdeBodega2(1, { destino: 'PATIO', items: [{ idLote: 16, cantidadCajas: 106 }] }, client),
    (e: any) => e.status === 409 && /105 disponibles/i.test(e.message),
  );
});

test('HU-18 CA-07/CA-11: traspasar 105 cajas desde Bodega 2 a Patio descuenta stock y arma pallets de 72 y 33', async () => {
  let nextPalletId = 200;
  let stockEliminado: any;
  const palletsCreados: any[] = [];
  const posicionesCreadas: any[] = [];
  const movs: any[] = [];
  const audits: any[] = [];

  const client = makeTxClient({
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Encargado de calidad' } }) },
    bodega: {
      findFirst: async ({ where }: any) =>
        where.tipo === 'CAMARA_FRIO_2'
          ? { idBodega: 2, nombre: 'Bodega 2', tipo: 'CAMARA_FRIO_2' }
          : { idBodega: 3, nombre: 'El Patio', tipo: 'PATIO' },
    },
    tipoEnvase: { findMany: async () => [{ idEnvase: 3, nombreEnvase: 'Caja Latas', cantidadMaxima: 72, activo: true }] },
    stockBodega2: {
      findUnique: async () => ({
        idStock: 10,
        cantidadCajas: 105,
        lote: { idLote: 16, codigoLote: '26-016', fechaProducida: new Date('2026-12-01T00:00:00Z'), tipoCerveza: { nombreCerveza: 'IPA', vidaUtil: 60 } },
      }),
      delete: async (args: any) => { stockEliminado = args; },
    },
    posicion: {
      upsert: async () => ({ idPosicion: 900, fila: 'P', columna: '1', nivel: 1 }),
    },
    pallet: {
      create: async ({ data }: any) => {
        const idPallet = nextPalletId++;
        palletsCreados.push({ idPallet, ...data });
        return { idPallet };
      },
    },
    palletPosicion: { create: async ({ data }: any) => { posicionesCreadas.push(data); } },
    movimiento: { create: async ({ data }: any) => { movs.push(data); } },
    auditoria: { create: async ({ data }: any) => { audits.push(data); } },
  });

  const res = await traspasarDesdeBodega2(3, { destino: 'PATIO', items: [{ idLote: 16, cantidadCajas: 105 }] }, client);
  assert.equal(res.totalPallets, 2);
  assert.equal(res.totalCajas, 105);
  assert.deepEqual(
    res.palletsCreados.map(p => p.cantidadCajas),
    [72, 33],
  );
  assert.deepEqual(stockEliminado, { where: { idStock: 10 } });
  assert.equal(palletsCreados.length, 2);
  assert.equal(palletsCreados[0].estado, 'PATIO');
  assert.equal(posicionesCreadas.length, 2);
  assert.equal(movs[0].destino, 'Armado desde Bodega 2');
  assert.equal(audits.length, 2);
  assert.equal(audits[0].accion, 'ARMAR_DESDE_BODEGA_2');
});

test('HU-18: traspasar desde Bodega 2 hacia Cámara rechaza celdas repetidas y acepta celdas válidas de latas', async () => {
  const baseTx = {
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } }) },
    bodega: {
      findFirst: async ({ where }: any) =>
        where.tipo === 'CAMARA_FRIO_2'
          ? { idBodega: 2, nombre: 'Bodega 2', tipo: 'CAMARA_FRIO_2' }
          : { idBodega: 1, nombre: 'Bodega 1', tipo: 'CAMARA_FRIO_1' },
    },
    tipoEnvase: { findMany: async () => [{ idEnvase: 3, nombreEnvase: 'Caja Latas', cantidadMaxima: 72, activo: true }] },
    stockBodega2: {
      findUnique: async () => ({
        idStock: 10,
        cantidadCajas: 105,
        lote: { idLote: 16, codigoLote: '26-016', fechaProducida: new Date('2026-12-01T00:00:00Z'), tipoCerveza: { nombreCerveza: 'IPA', vidaUtil: 60 } },
      }),
      delete: async () => {},
    },
    posicion: {
      findMany: async () => [
        { idPosicion: 1, fila: 'A', columna: '1', nivel: 1 },
        { idPosicion: 2, fila: 'A', columna: '2', nivel: 1 },
      ],
    },
    palletPosicion: { findMany: async () => [], create: async () => {} },
    pallet: { create: async () => ({ idPallet: 300 }) },
    movimiento: { create: async () => {} },
    auditoria: { create: async () => {} },
  };

  // Celda repetida → 400
  await assert.rejects(
    traspasarDesdeBodega2(
      1,
      {
        destino: 'CAMARA_FRIO_1',
        items: [{ idLote: 16, cantidadCajas: 105 }],
        posiciones: [
          { row: 0, col: 0, nivel: 1 },
          { row: 0, col: 0, nivel: 1 },
        ],
      },
      makeTxClient(baseTx),
    ),
    (e: any) => e.status === 400 && /repetida/i.test(e.message),
  );

  // Dos celdas válidas → éxito
  const ok = await traspasarDesdeBodega2(
    1,
    {
      destino: 'CAMARA_FRIO_1',
      items: [{ idLote: 16, cantidadCajas: 105 }],
      posiciones: [
        { row: 0, col: 0, nivel: 1 },
        { row: 0, col: 1, nivel: 1 },
      ],
    },
    makeTxClient(baseTx),
  );
  assert.equal(ok.totalPallets, 2);
  assert.deepEqual(
    ok.palletsCreados.map(p => p.ubicacion),
    ['A1 · Nivel 1', 'A2 · Nivel 1'],
  );
});

test('HU-18 CA-04: traspasarPatioACamara ubica pallets en Cámara y registra Movimiento + Auditoría', async () => {
  const movs: any[] = [];
  const audits: any[] = [];
  const palletUpdates: any[] = [];
  const posUpdates: any[] = [];

  const client = makeTxClient({
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } }) },
    bodega: { findFirst: async () => ({ idBodega: 1, nombre: 'Bodega 1', tipo: 'CAMARA_FRIO_1' }) },
    posicion: {
      findMany: async () => [
        { idPosicion: 1, fila: 'A', columna: '1', nivel: 1 },
        { idPosicion: 5, fila: 'A', columna: '5', nivel: 1 },
        { idPosicion: 6, fila: 'A', columna: '5', nivel: 2 },
      ],
    },
    palletPosicion: {
      findMany: async () => [],
      update: async (args: any) => { posUpdates.push(args); },
    },
    pallet: {
      findUnique: async () => ({
        idPallet: 77,
        estado: 'PATIO',
        lote: { codigoLote: '26-077', tipoCerveza: { nombreCerveza: 'Lager' } },
        tipoEnvase: { nombreEnvase: 'Barril Euro' },
        posicionActual: {
          idPosicion: 900,
          cantidad: 16,
          posicion: { idBodega: 3, fila: 'P', columna: '1', nivel: 1, bodega: { tipo: 'PATIO', nombre: 'El Patio' } },
        },
      }),
      update: async (args: any) => { palletUpdates.push(args); },
    },
    movimiento: { create: async ({ data }: any) => { movs.push(data); } },
    auditoria: { create: async ({ data }: any) => { audits.push(data); } },
  });

  const res = await traspasarPatioACamara(
    1,
    { items: [{ idPallet: 77, posicion: { row: 0, col: 4, nivel: 1 } }] },
    client,
  );
  assert.equal(res.traspasados, 1);
  assert.equal(res.pallets[0].posicion, 'A5 · Nivel 1');
  assert.equal(palletUpdates[0].data.estado, 'EN_CAMARA');
  assert.equal(posUpdates[0].data.idPosicion, 5);
  assert.equal(movs[0].idPosicionOrigen, 900);
  assert.equal(movs[0].idPosicionDestino, 5);
  assert.equal(audits[0].accion, 'TRASPASO_PATIO_CAMARA');
});

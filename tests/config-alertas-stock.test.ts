import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluarReglasStock, type ReglaAlertaStored, type StockBodega2Snapshot, type StockPalletSnapshot } from '../src/services/config-alertas.service';

const cervezas = new Map<number, string>([
  [1, 'Lager'],
  [2, 'IPA'],
  [3, 'Stout'],
]);

const envases = new Map<number, string>([
  [1, 'Caja de latas'],
  [2, 'Barril Euro'],
  [3, 'Barril Slim'],
]);

// 6 pallets físicos en Cámara/Patio
const pallets: StockPalletSnapshot[] = [
  { idCerveza: 1, idEnvase: 1, estado: 'EN_CAMARA', cantidadProductos: 72 },
  { idCerveza: 1, idEnvase: 1, estado: 'EN_CAMARA', cantidadProductos: 72 },
  { idCerveza: 1, idEnvase: 2, estado: 'EN_CAMARA', cantidadProductos: 16 },
  { idCerveza: 1, idEnvase: 2, estado: 'EN_CAMARA', cantidadProductos: 16 },
  { idCerveza: 2, idEnvase: 2, estado: 'PATIO', cantidadProductos: 10 },
  { idCerveza: 3, idEnvase: 3, estado: 'EN_CAMARA', cantidadProductos: 14 },
];

// Bodega 2: 72 cajas Lager (= 1 pallet equiv) + 36 cajas IPA (= 0.5 pallet equiv)
const bodega2: StockBodega2Snapshot[] = [
  { idCerveza: 1, cantidadCajas: 72 },
  { idCerveza: 2, cantidadCajas: 36 },
];

test('evaluarReglasStock: evalúa stock mínimo y máximo en pallets por estilo, envase, ambos y general (incluyendo Bodega 2)', () => {
  const reglas: ReglaAlertaStored[] = [
    // Solo estilo: Stout tiene 1 pallet < 2 -> CRÍTICO (1 <= floor(2*0.5))
    { clave: 'CONFIG_ALERTA_1', nombre: 'Mínimo Stout', tipo: 'STOCK_MINIMO', valor: 2, orden: 'FEFO', idCerveza: 3, idEnvase: null, activo: true },
    // Solo envase: Barril Euro tiene 2 cámara + 1 patio = 3 pallets > 2 -> CRÍTICO (3 >= ceil(2*1.5))
    { clave: 'CONFIG_ALERTA_2', nombre: 'Máximo Euro', tipo: 'STOCK_MAXIMO', valor: 2, orden: 'FEFO', idCerveza: null, idEnvase: 2, activo: true },
    // Ambos (estilo + envase): IPA en Caja de latas tiene 0 cámara/patio + 0.5 bodega2 = 0.5 pallets < 1 -> PREVENTIVO (0.5 > floor(1*0.5)=0)
    { clave: 'CONFIG_ALERTA_3', nombre: 'Mínimo IPA Latas', tipo: 'STOCK_MINIMO', valor: 1, orden: 'FEFO', idCerveza: 2, idEnvase: 1, activo: true },
    // Ambos (Lager + Caja de latas): 2 cámara + 1 bodega2 = 3 pallets > 2 -> CRÍTICO (3 >= ceil(2*1.5))
    { clave: 'CONFIG_ALERTA_4', nombre: 'Máximo Lager Latas', tipo: 'STOCK_MAXIMO', valor: 2, orden: 'FEFO', idCerveza: 1, idEnvase: 1, activo: true },
    // General (ambos null): total = 6 + 1.5 = 7.5 pallets >= 5 -> ÓPTIMO (activo)
    { clave: 'CONFIG_ALERTA_5', nombre: 'Mínimo Global OK', tipo: 'STOCK_MINIMO', valor: 5, orden: 'FEFO', idCerveza: null, idEnvase: null, activo: true },
    // Regla inactiva -> ignorada
    { clave: 'CONFIG_ALERTA_6', nombre: 'Inactiva', tipo: 'STOCK_MINIMO', valor: 99, orden: 'FEFO', idCerveza: 3, idEnvase: null, activo: false },
    // Reglas fijas de vencimiento/orden -> ignoradas por evaluador de stock
    { clave: 'CONFIG_ALERTA_7', nombre: 'Vencimiento', tipo: 'VENCIMIENTO', valor: 7, orden: 'FEFO', activo: true },
    { clave: 'CONFIG_ALERTA_8', nombre: 'Orden', tipo: 'ORDEN', valor: null, orden: 'FEFO', activo: true },
  ];

  const result = evaluarReglasStock({
    reglas,
    pallets,
    bodega2,
    cervezas,
    envases,
    idEnvaseLatas: 1,
    maxCajasLatas: 72,
  });

  assert.equal(result.reglasActivas, 5);
  assert.equal(result.alertas.length, 4);
  assert.equal(result.evaluadas.length, 5);

  const byKey = new Map(result.evaluadas.map(a => [a.clave, a]));

  assert.equal(byKey.get('CONFIG_ALERTA_1')?.stockActual, 1);
  assert.equal(byKey.get('CONFIG_ALERTA_1')?.severidad, 'critico');

  assert.equal(byKey.get('CONFIG_ALERTA_2')?.stockActual, 3);
  assert.deepEqual(byKey.get('CONFIG_ALERTA_2')?.desglose, { camara: 2, patio: 1, bodega2: 0 });
  assert.equal(byKey.get('CONFIG_ALERTA_2')?.severidad, 'critico');

  assert.equal(byKey.get('CONFIG_ALERTA_3')?.stockActual, 0.5);
  assert.deepEqual(byKey.get('CONFIG_ALERTA_3')?.desglose, { camara: 0, patio: 0, bodega2: 0.5 });
  assert.equal(byKey.get('CONFIG_ALERTA_3')?.severidad, 'preventivo');

  assert.equal(byKey.get('CONFIG_ALERTA_4')?.stockActual, 3);
  assert.deepEqual(byKey.get('CONFIG_ALERTA_4')?.desglose, { camara: 2, patio: 0, bodega2: 1 });

  assert.equal(byKey.get('CONFIG_ALERTA_5')?.stockActual, 7.5);
  assert.equal(byKey.get('CONFIG_ALERTA_5')?.severidad, 'activo');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deshacerPasoOrganizacion, ejecutarPasoOrganizacion } from '../src/services/organizacion.service';
import { calcularFirmaEstado } from '../src/services/organizacion-helpers';
import { palletOperation } from '../src/services/pallet-operations.service';

function crearMockDb(opts: {
  actorActivo?: boolean;
  enCamara: Array<{
    idPallet: number;
    lote: string;
    estilo: string;
    envase: string;
    cantidad: number;
    fila: string;
    columna: string;
    nivel: number;
    idPosicion: number;
  }>;
  enPatio?: Array<{
    idPallet: number;
    lote: string;
    estilo: string;
    envase: string;
    cantidad: number;
    idPosicion: number;
  }>;
}) {
  const actorActivo = opts.actorActivo ?? true;
  const enCamara = opts.enCamara.map(item => ({ ...item }));
  const enPatio = (opts.enPatio ?? []).map(item => ({ ...item }));
  const movimientos: any[] = [];
  const auditorias: any[] = [];
  const posiciones = [
    { idPosicion: 1, idBodega: 1, fila: 'A', columna: '5', nivel: 1 },
    { idPosicion: 2, idBodega: 1, fila: 'A', columna: '5', nivel: 2 },
    { idPosicion: 3, idBodega: 1, fila: 'A', columna: '6', nivel: 1 },
    { idPosicion: 4, idBodega: 1, fila: 'A', columna: '6', nivel: 2 },
    { idPosicion: 5, idBodega: 1, fila: 'B', columna: '1', nivel: 1 },
    { idPosicion: 99, idBodega: 2, fila: 'P', columna: '1', nivel: 1 },
  ];

  const makePalletObj = (p: {
    idPallet: number; lote: string; estilo: string; envase: string; cantidad: number;
    estado: 'EN_CAMARA' | 'PATIO'; idPosicion: number; fila: string; columna: string; nivel: number; idBodega: number;
  }) => ({
    idPallet: p.idPallet,
    estado: p.estado,
    cantidadProductos: p.cantidad,
    fechaIngreso: new Date('2026-12-20T12:00:00Z'),
    lote: { codigoLote: p.lote, fechaProducida: new Date('2026-12-18T00:00:00Z'), tipoCerveza: { nombreCerveza: p.estilo, horasMaxFueraACamara: 24 } },
    tipoEnvase: { nombreEnvase: p.envase },
    posicionActual: {
      idPallet: p.idPallet,
      idPosicion: p.idPosicion,
      cantidad: p.cantidad,
      fechaIngreso: new Date('2026-12-20T12:00:00Z'),
      posicion: { idPosicion: p.idPosicion, idBodega: p.idBodega, fila: p.fila, columna: p.columna, nivel: p.nivel },
    },
  });

  const tx = {
    usuario: {
      findUnique: async () => (actorActivo ? { estado: true } : { estado: false }),
    },
    bodega: {
      findFirst: async ({ where }: any) => {
        if (where.tipo === 'CAMARA_FRIO_1') return { idBodega: 1, tipo: 'CAMARA_FRIO_1', nombre: 'Bodega 1' };
        if (where.tipo === 'PATIO') return { idBodega: 2, tipo: 'PATIO', nombre: 'Patio' };
        return null;
      },
    },
    posicion: {
      findMany: async ({ where }: any) => posiciones.filter(p => p.idBodega === where.idBodega),
      upsert: async ({ where, create }: any) => {
        const key = where.idBodega_fila_columna_nivel;
        let found = posiciones.find(p => p.idBodega === key.idBodega && p.fila === key.fila && p.columna === key.columna && p.nivel === key.nivel);
        if (!found) {
          found = { idPosicion: 100 + posiciones.length, idBodega: create.idBodega, fila: create.fila, columna: create.columna, nivel: create.nivel };
          posiciones.push(found);
        }
        return found;
      },
    },
    palletPosicion: {
      findMany: async () => enCamara.map(c => ({
        idPallet: c.idPallet,
        idPosicion: c.idPosicion,
        cantidad: c.cantidad,
        posicion: { idPosicion: c.idPosicion, idBodega: 1, fila: c.fila, columna: c.columna, nivel: c.nivel },
        pallet: makePalletObj({ ...c, estado: 'EN_CAMARA', idBodega: 1 }),
      })),
      upsert: async ({ where, update }: any) => {
        const pos = posiciones.find(p => p.idPosicion === update.idPosicion)!;
        const idxCam = enCamara.findIndex(c => c.idPallet === where.idPallet);
        const idxPat = enPatio.findIndex(c => c.idPallet === where.idPallet);
        const base = idxCam !== -1 ? enCamara.splice(idxCam, 1)[0] : enPatio.splice(idxPat, 1)[0];
        if (pos.idBodega === 1) {
          enCamara.push({ ...base, idPosicion: pos.idPosicion, fila: pos.fila, columna: pos.columna, nivel: pos.nivel });
        } else {
          enPatio.push({ idPallet: base.idPallet, lote: base.lote, estilo: base.estilo, envase: base.envase, cantidad: base.cantidad, idPosicion: pos.idPosicion });
        }
      },
    },
    pallet: {
      findMany: async () => enPatio.map(p => makePalletObj({ ...p, estado: 'PATIO', idBodega: 2, fila: 'P', columna: '1', nivel: 1 })),
      findUnique: async ({ where }: any) => {
        const c = enCamara.find(item => item.idPallet === where.idPallet);
        if (c) return makePalletObj({ ...c, estado: 'EN_CAMARA', idBodega: 1 });
        const p = enPatio.find(item => item.idPallet === where.idPallet);
        if (p) return makePalletObj({ ...p, estado: 'PATIO', idBodega: 2, fila: 'P', columna: '1', nivel: 1 });
        return null;
      },
      update: async () => undefined,
    },
    movimiento: {
      create: async ({ data }: any) => { movimientos.push(data); },
    },
    auditoria: {
      create: async ({ data }: any) => { auditorias.push(data); },
    },
  };

  const firmaInicial = calcularFirmaEstado(
    enCamara.map(c => ({ idPallet: c.idPallet, fila: c.fila, columna: c.columna, nivel: c.nivel })),
    enPatio.map(p => ({ idPallet: p.idPallet })),
  );

  return {
    db: { $transaction: async (fn: any) => fn(tx) } as any,
    firmaInicial,
    enCamara,
    enPatio,
    movimientos,
    auditorias,
  };
}

test('HU-15 deshacer: revierte un paso CAMARA -> CAMARA, registra movimiento y auditoría inmutable', async () => {
  const mock = crearMockDb({
    enCamara: [
      { idPallet: 10, lote: '26-101', estilo: 'Lager', envase: 'Barril Euro', cantidad: 16, fila: 'A', columna: '5', nivel: 1, idPosicion: 1 },
      { idPallet: 11, lote: '26-102', estilo: 'Lager', envase: 'Barril Euro', cantidad: 16, fila: 'A', columna: '6', nivel: 1, idPosicion: 3 },
    ],
  });

  const resp = await deshacerPasoOrganizacion(7, {
    organizacionId: 'ORG-TEST-1',
    pasoNumero: 1,
    totalPasos: 3,
    palletId: 11,
    origenOriginal: 'A5',
    nivelOrigenOriginal: 2,
    destinoActual: 'A6',
    nivelDestinoActual: 1,
    firmaEstado: mock.firmaInicial,
  }, mock.db);

  assert.equal(resp.deshecho, true);
  assert.equal(resp.movimiento.desde, 'A6');
  assert.equal(resp.movimiento.hacia, 'A5');
  assert.equal(resp.movimiento.nivelHacia, 2);
  assert.notEqual(resp.firmaEstado, mock.firmaInicial);
  assert.equal(mock.movimientos.length, 1);
  assert.equal(mock.movimientos[0].destino, null);
  assert.equal(mock.auditorias.length, 1);
  assert.equal(mock.auditorias[0].accion, 'DESHACER_ORGANIZAR_CAMARA');
  assert.equal(mock.auditorias[0].fechaHora, mock.movimientos[0].fechaMovimiento);
  const detalle = JSON.parse(mock.auditorias[0].detalle);
  assert.equal(detalle.deshecho, true);
  assert.equal(detalle.antes, 'A6 · Nivel 1');
  assert.equal(detalle.despues, 'A5 · Nivel 2');
});

test('HU-15 deshacer: revierte un paso PATIO -> CAMARA devolviendo el pallet al Patio', async () => {
  const mock = crearMockDb({
    enCamara: [
      { idPallet: 20, lote: '26-200', estilo: 'IPA', envase: 'Caja Latas', cantidad: 72, fila: 'B', columna: '1', nivel: 1, idPosicion: 5 },
    ],
  });

  const resp = await deshacerPasoOrganizacion(7, {
    organizacionId: 'ORG-TEST-2',
    pasoNumero: 2,
    totalPasos: 4,
    palletId: 20,
    origenOriginal: 'PATIO',
    nivelOrigenOriginal: null,
    destinoActual: 'B1',
    nivelDestinoActual: 1,
    firmaEstado: mock.firmaInicial,
  }, mock.db);

  assert.equal(resp.deshecho, true);
  assert.equal(resp.movimiento.hacia, 'PATIO');
  assert.equal(resp.movimiento.nivelHacia, null);
  assert.equal(mock.enCamara.length, 0);
  assert.equal(mock.enPatio.length, 1);
  assert.equal(mock.enPatio[0].idPallet, 20);
});

test('HU-15 deshacer: revierte un paso CAMARA -> PATIO devolviendo el pallet a su celda y nivel original', async () => {
  const mock = crearMockDb({
    enCamara: [
      { idPallet: 30, lote: '26-300', estilo: 'Stout', envase: 'Barril Euro', cantidad: 16, fila: 'A', columna: '5', nivel: 1, idPosicion: 1 },
    ],
    enPatio: [
      { idPallet: 31, lote: '26-301', estilo: 'Stout', envase: 'Petainer', cantidad: 9, idPosicion: 99 },
    ],
  });

  const resp = await deshacerPasoOrganizacion(7, {
    organizacionId: 'ORG-TEST-3',
    pasoNumero: 1,
    totalPasos: 5,
    palletId: 31,
    origenOriginal: 'A5',
    nivelOrigenOriginal: 2,
    destinoActual: 'PATIO',
    nivelDestinoActual: null,
    firmaEstado: mock.firmaInicial,
  }, mock.db);

  assert.equal(resp.deshecho, true);
  assert.equal(resp.movimiento.desde, 'PATIO');
  assert.equal(resp.movimiento.hacia, 'A5');
  assert.equal(resp.movimiento.nivelHacia, 2);
  assert.equal(mock.enPatio.length, 0);
  assert.equal(mock.enCamara.length, 2);
});

test('HU-15 deshacer: rechaza con 409 si la cámara cambió en paralelo (firmaEstado distinta)', async () => {
  const mock = crearMockDb({
    enCamara: [
      { idPallet: 10, lote: '26-101', estilo: 'Lager', envase: 'Barril Euro', cantidad: 16, fila: 'A', columna: '6', nivel: 1, idPosicion: 3 },
    ],
  });

  await assert.rejects(
    deshacerPasoOrganizacion(7, {
      organizacionId: 'ORG-TEST-4',
      pasoNumero: 1,
      totalPasos: 2,
      palletId: 10,
      origenOriginal: 'A5',
      nivelOrigenOriginal: 1,
      destinoActual: 'A6',
      nivelDestinoActual: 1,
      firmaEstado: 'firma-desactualizada-1234',
    }, mock.db),
    (err: any) => err.status === 409,
  );
  assert.equal(mock.movimientos.length, 0);
  assert.equal(mock.auditorias.length, 0);
});

test('HU-15 deshacer: rechaza con 403 si el usuario está inactivo', async () => {
  const mock = crearMockDb({ actorActivo: false, enCamara: [] });
  await assert.rejects(
    deshacerPasoOrganizacion(7, {
      organizacionId: 'ORG-TEST-5',
      pasoNumero: 1,
      totalPasos: 1,
      palletId: 10,
      origenOriginal: 'PATIO',
      destinoActual: 'A5',
      firmaEstado: mock.firmaInicial,
    }, mock.db),
    (err: any) => err.status === 403,
  );
});

test('HU-13 CA-07: reorganizar con excepcionesFifo registra auditoría MOVER_FUERA_FIFO', async () => {
  const auditorias: any[] = [];
  const movimientos: any[] = [];
  const tx = {
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de Planta' } }) },
    bodega: { findFirst: async () => ({ idBodega: 1, tipo: 'CAMARA_FRIO_1' }) },
    palletPosicion: {
      findMany: async () => [
        {
          idPallet: 1, idPosicion: 10, cantidad: 16,
          posicion: { idPosicion: 10, idBodega: 1, fila: 'A', columna: '5', nivel: 1 },
          pallet: { estado: 'EN_CAMARA', tipoEnvase: { nombreEnvase: 'Barril Euro' } },
        },
        {
          idPallet: 2, idPosicion: 20, cantidad: 16,
          posicion: { idPosicion: 20, idBodega: 1, fila: 'A', columna: '6', nivel: 1 },
          pallet: { estado: 'EN_CAMARA', tipoEnvase: { nombreEnvase: 'Barril Euro' } },
        },
      ],
      update: async () => undefined,
    },
    posicion: {
      findMany: async () => [
        { idPosicion: 10, idBodega: 1, fila: 'A', columna: '5', nivel: 1 },
        { idPosicion: 11, idBodega: 1, fila: 'A', columna: '5', nivel: 2 },
        { idPosicion: 20, idBodega: 1, fila: 'A', columna: '6', nivel: 1 },
      ],
    },
    movimiento: { create: async ({ data }: any) => { movimientos.push(data); } },
    auditoria: { create: async ({ data }: any) => { auditorias.push(data); } },
  };
  const client = { $transaction: async (fn: any) => fn(tx) } as any;
  const resp = await palletOperation(7, {
    kind: 'layout',
    moves: [{ id: 2, posicion: { row: 0, col: 4, nivel: 2 } }],
    expected: [
      { id: 1, posicion: { row: 0, col: 4, nivel: 1 } },
      { id: 2, posicion: { row: 0, col: 5, nivel: 1 } },
    ],
    excepcionesFifo: [{
      idPallet: 2,
      lote: '26-050',
      destino: 'A5 · Nivel 2',
      fechaVencimiento: '2027-02-15',
      palletsBloqueados: [{ idPallet: 1, lote: '26-001', fechaVencimiento: '2026-12-30' }],
    }],
  }, client);

  assert.equal(resp.guardado, true);
  assert.equal(movimientos.length, 1);
  assert.equal(auditorias.length, 1);
  assert.equal(auditorias[0].accion, 'MOVER_FUERA_FIFO');
  assert.equal(auditorias[0].idEntidad, 2);
  const detalle = JSON.parse(auditorias[0].detalle);
  assert.equal(detalle.lote, '26-050');
  assert.equal(detalle.palletsBloqueados[0].lote, '26-001');
});

test('HU-15 manual: ejecutarPaso con posición manual y excepcionFifo registra ORGANIZAR_CAMARA + MOVER_FUERA_FIFO', async () => {
  const mock = crearMockDb({
    enCamara: [
      { idPallet: 10, lote: '26-101', estilo: 'Lager', envase: 'Barril Euro', cantidad: 16, fila: 'A', columna: '5', nivel: 1, idPosicion: 1 },
      { idPallet: 11, lote: '26-102', estilo: 'Lager', envase: 'Barril Euro', cantidad: 16, fila: 'A', columna: '6', nivel: 1, idPosicion: 3 },
    ],
  });

  const resp = await ejecutarPasoOrganizacion(7, {
    organizacionId: 'ORG-MANUAL-1',
    pasoNumero: 1,
    totalPasos: 3,
    palletId: 11,
    origen: 'A6',
    destino: 'A5',
    nivelDestino: 2,
    firmaEstado: mock.firmaInicial,
    manual: true,
    destinoSugerido: 'B5',
    excepcionFifo: true,
    lotesBloqueados: ['26-101'],
  }, mock.db);

  assert.equal(resp.guardado, true);
  assert.equal(resp.movimiento.destino, 'A5');
  assert.equal(resp.movimiento.nivelDestino, 2);
  assert.equal(mock.movimientos.length, 1);
  assert.equal(mock.auditorias.length, 2);
  assert.equal(mock.auditorias[0].accion, 'ORGANIZAR_CAMARA');
  assert.equal(mock.auditorias[1].accion, 'MOVER_FUERA_FIFO');
  const detalleOrg = JSON.parse(mock.auditorias[0].detalle);
  assert.equal(detalleOrg.manual, true);
  assert.equal(detalleOrg.destinoSugerido, 'B5');
  assert.equal(detalleOrg.excepcionFifo, true);
  const detalleFifo = JSON.parse(mock.auditorias[1].detalle);
  assert.deepEqual(detalleFifo.lotesBloqueados, ['26-101']);
});

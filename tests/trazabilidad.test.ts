import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trazabilidadPallet } from '../src/controllers/trazabilidad.controller';
import { prisma } from '../src/lib/prisma';
import { getTrazabilidadPallet } from '../src/services/actividad.service';
import { canViewHistory, palletPermissions } from '../src/services/pallet-permissions.service';

const ESTADOS_ACTIVOS_Y_DESPACHADOS = [
  'PATIO',
  'EN_CAMARA',
  'EN_CAMION',
  'DESPACHADO',
  'ENTREGADO',
  'RESERVADO',
];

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
  assert.deepEqual(filtroLote, { idLote: 7, estado: { in: ESTADOS_ACTIVOS_Y_DESPACHADOS } });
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

test('HU08-CP-06: todos los cargos activos pueden ver historial y trazabilidad responde 200', async (t) => {
  for (const role of ['Jefe de planta', 'Calidad', 'Personal de reparto', 'Ayudante', 'Operario', 'Encargado']) {
    assert.equal(canViewHistory(role), true);
    const perms = await palletPermissions(5, {
      usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: role } }) } as any,
    });
    assert.equal(perms.historial, true);
  }
  await assert.rejects(
    palletPermissions(5, {
      usuario: { findUnique: async () => ({ estado: false, tipoUsuario: { nombreTipo: 'Personal de reparto' } }) } as any,
    }),
    (e: any) => e.status === 403,
  );

  const origUsuario = prisma.usuario.findUnique;
  const origPalletFindUnique = prisma.pallet.findUnique;
  const origPalletFindMany = prisma.pallet.findMany;
  const origMovimientoFindMany = prisma.movimiento.findMany;
  const origAuditoriaFindMany = prisma.auditoria.findMany;
  t.after(() => {
    prisma.usuario.findUnique = origUsuario;
    prisma.pallet.findUnique = origPalletFindUnique;
    prisma.pallet.findMany = origPalletFindMany;
    prisma.movimiento.findMany = origMovimientoFindMany;
    prisma.auditoria.findMany = origAuditoriaFindMany;
  });

  prisma.usuario.findUnique = (async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Personal de reparto' } })) as any;
  prisma.pallet.findUnique = (async () => ({ idLote: 7 })) as any;
  prisma.pallet.findMany = (async () => [
    { idPallet: 1, estado: 'EN_CAMARA', cantidadProductos: 10, posicionActual: { cantidad: 10, posicion: { espacioFisico: 'A1' } } },
  ]) as any;
  prisma.movimiento.findMany = (async () => [movimiento(1, {})]) as any;
  prisma.auditoria.findMany = (async () => []) as any;

  let statusCode = 200;
  let body: any;
  const res = {
    status(code: number) { statusCode = code; return this; },
    json(payload: any) { body = payload; return this; },
  } as any;

  await trazabilidadPallet({ params: { id: '1' }, user: { idUsuario: 9 } } as any, res, (() => {}) as any);

  assert.equal(statusCode, 200);
  assert.equal(body.success, true);
  assert.equal(body.data.palletsLote.length, 1);
  assert.equal(body.data.movimientos.length, 1);
});

test('HU08-CP-09: excluye pallets en estado ELIMINADO de palletsLote y de su total', async () => {
  let filtroLote: any;
  const db = {
    pallet: {
      findUnique: async () => ({ idLote: 7 }),
      findMany: async ({ where }: any) => {
        filtroLote = where;
        return [
          { idPallet: 1, estado: 'PATIO', cantidadProductos: 12, posicionActual: { cantidad: 12, posicion: { bodega: { nombre: 'El Patio', tipo: 'PATIO' } } } },
          { idPallet: 2, estado: 'ELIMINADO', cantidadProductos: 12, posicionActual: null },
          { idPallet: 3, estado: 'DESPACHADO', cantidadProductos: 0, posicionActual: null },
        ];
      },
    },
    movimiento: { findMany: async () => [] },
    auditoria: { findMany: async () => [] },
  } as any;

  const resultado = await getTrazabilidadPallet(1, db);

  assert.deepEqual(filtroLote, { idLote: 7, estado: { in: ESTADOS_ACTIVOS_Y_DESPACHADOS } });
  assert.equal(resultado?.palletsLote.length, 2);
  assert.deepEqual(resultado?.palletsLote.map(p => p.id), ['1', '3']);
});

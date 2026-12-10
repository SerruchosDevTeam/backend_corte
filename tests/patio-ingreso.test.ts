import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { createPatioIngreso } from '../src/services/patio-ingreso.service';
import { patioIngresoSchema } from '../src/schemas/patio-ingreso.schema';

const anio = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/Santiago' }).formatToParts(new Date()).find(part => part.type === 'year')!.value.slice(-2);
const input = {
  codigoLote: `${anio}-501`, idCerveza: 4, idEnvase: 2,
  cantidad: 32, numeroPallets: 5, fechaEnvasado: '2026-10-20T12:00:00.000Z',
  notaCalidad: 'Lote revisado',
};

test('ingreso de Patio: crea cinco pallets del mismo lote y cinco filas visibles', async () => {
  const writes: Record<string, any> = {};
  let nextId = 101;
  const tx = {
    lote: { upsert: async ({ create }: any) => { writes.lote = create; return { idLote: 17, ...create }; } },
    posicion: { upsert: async ({ where }: any) => { writes.position = where; return { idPosicion: 8 }; } },
    pallet: {
      create: async ({ data }: any) => { (writes.pallets ??= []).push(data); return { idPallet: nextId++ }; },
    },
    palletPosicion: { createMany: async ({ data }: any) => { writes.positions = data; } },
    auditoria: { createMany: async ({ data }: any) => { writes.activity = data; } },
    notaCalidad: { createMany: async ({ data }: any) => { writes.notes = data; } },
  };
  const db = {
    tipoCerveza: { findFirst: async () => ({ idCerveza: 4, nombreCerveza: 'Stout', vidaUtil: 180 }) },
    tipoEnvase: { findFirst: async () => ({ idEnvase: 2, nombreEnvase: 'Barril Euro 30L', cantidadMaxima: 60 }) },
    bodega: { findFirst: async () => ({ idBodega: 3, nombre: 'El Patio' }) },
    $transaction: async (callback: any) => callback(tx),
  } as any;
  const result = await createPatioIngreso(7, input, db);

  assert.equal(result.rows.length, 5);
  assert.deepEqual(result.rows.map(row => row.id), [101, 102, 103, 104, 105]);
  for (const row of result.rows) {
    assert.equal(row.lote, input.codigoLote); assert.equal(row.cerveza, 'Stout');
    assert.equal(row.envase, 'Barril Euro 30L'); assert.equal(row.cantidad, 32);
    assert.equal(row.estado, 'PATIO'); assert.equal(row.fechaEnvasado, input.fechaEnvasado);
  }
  assert.equal(writes.pallets.length, 5);
  assert.ok(writes.pallets.every((pallet: any) => pallet.idLote === 17 && pallet.cantidadProductos === 32 && pallet.estado === 'PATIO'));
  assert.equal(writes.positions.length, 5);
  assert.deepEqual(writes.positions.map((position: any) => position.idPallet), [101, 102, 103, 104, 105]);
  assert.ok(writes.positions.every((position: any) => position.idPosicion === 8));
  assert.deepEqual(writes.activity.map((entry: any) => entry.idEntidad), [101, 102, 103, 104, 105]);
  assert.ok(writes.activity.every((entry: any) => entry.accion === 'INGRESO_PATIO' && entry.idUsuario === 7 &&
    JSON.parse(entry.detalle).cantidad === 32));
  assert.equal(writes.notes.length, 5);
  assert.ok(writes.notes.every((note: any) => note.idUsuario === 7 && note.contenido === 'Lote revisado'));
  assert.equal('fotos' in writes.lote, false);
});

test('ingreso de Patio: reutiliza un lote existente en Patio o Cámara sin vincular pallets anteriores', async () => {
  const productionDate = new Date('2026-09-20T00:00:00.000Z');
  const created: any[] = [];
  const positions: any[] = [];
  const activity: any[] = [];
  const notes: any[] = [];
  let nextId = 201;
  const tx = {
    lote: { upsert: async () => ({ idLote: 17, codigoLote: input.codigoLote, idCerveza: 4, fechaProducida: productionDate }) },
    posicion: { upsert: async () => ({ idPosicion: 8 }) },
    pallet: { create: async ({ data }: any) => { created.push(data); return { idPallet: nextId++ }; } },
    palletPosicion: { createMany: async ({ data }: any) => { positions.push(...data); } },
    auditoria: { createMany: async ({ data }: any) => { activity.push(...data); } },
    notaCalidad: { createMany: async ({ data }: any) => { notes.push(...data); } },
  };
  const db = {
    tipoCerveza: { findFirst: async () => ({ idCerveza: 4, nombreCerveza: 'Stout', vidaUtil: 180 }) },
    tipoEnvase: { findFirst: async () => ({ idEnvase: 2, nombreEnvase: 'Barril Euro 30L', cantidadMaxima: 60 }) },
    bodega: { findFirst: async () => ({ idBodega: 3, nombre: 'El Patio' }) },
    $transaction: async (callback: any) => callback(tx),
  } as any;
  const result = await createPatioIngreso(7, { ...input, numeroPallets: 2 }, db);
  assert.deepEqual(result.rows.map(row => row.id), [201, 202]);
  assert.ok(result.rows.every(row => row.fechaEnvasado === productionDate.toISOString()));
  assert.ok(result.rows.every(row => row.vencimiento === '2027-03-19T00:00:00.000Z'));
  assert.deepEqual(positions.map(position => position.idPallet), [201, 202]);
  assert.deepEqual(activity.map(entry => entry.idEntidad), [201, 202]);
  assert.deepEqual(notes.map(note => note.idPallet), [201, 202]);
  assert.equal(created.length, 2);
  assert.ok(created.every(pallet => pallet.idLote === 17 && pallet.idEnvase === 2));
});

test('ingreso de Patio: rechaza otra cerveza para el mismo lote sin crear pallets', async () => {
  let creations = 0;
  const db = {
    tipoCerveza: { findFirst: async () => ({ idCerveza: 4, nombreCerveza: 'Stout', vidaUtil: 180 }) },
    tipoEnvase: { findFirst: async () => ({ idEnvase: 2, nombreEnvase: 'Barril Euro', cantidadMaxima: 60 }) },
    bodega: { findFirst: async () => ({ idBodega: 3, nombre: 'Patio' }) },
    $transaction: async (callback: any) => callback({
      lote: { upsert: async () => ({ idLote: 17, codigoLote: input.codigoLote, idCerveza: 1, fechaProducida: new Date() }) },
      pallet: { create: async () => { creations++; } },
    }),
  } as any;
  await assert.rejects(createPatioIngreso(7, input, db), (error: any) => error.status === 409 && /otro tipo de cerveza/.test(error.message));
  assert.equal(creations, 0);
});

test('ingreso de Patio: acepta datos sin imágenes y rechaza fotos en la solicitud', () => {
  assert.equal(patioIngresoSchema.safeParse(input).success, true);
  assert.equal(patioIngresoSchema.safeParse({ ...input, codigoLote: `${anio}-001` }).success, true);
  assert.equal(patioIngresoSchema.safeParse({ ...input, codigoLote: `${anio}-999` }).success, true);
  // Año anterior permitido (lote envasado en diciembre e ingresado en enero); año futuro no.
  assert.equal(patioIngresoSchema.safeParse({ ...input, codigoLote: `${String(Number(anio) - 1).padStart(2, '0')}-123` }).success, true);
  assert.equal(patioIngresoSchema.safeParse({ ...input, codigoLote: `${String(Number(anio) + 1).padStart(2, '0')}-123` }).success, false);
  for (const bad of [
    { ...input, numeroPallets: 0 },
    { ...input, fotos: ['data:image/png;base64,aGVsbG8='] },
    { ...input, fotos: [] },
    ...[`${anio}-000`, `${anio}-A01`, `${anio}-01A`, `${anio}-12`, `${anio}-1000`,
      `${anio}501`, ` ${anio}-501`, `${String(Number(anio) + 1).padStart(2, '0')}-501`]
      .map(codigoLote => ({ ...input, codigoLote })),
  ]) assert.equal(patioIngresoSchema.safeParse(bad).success, false);
});

test('ingreso de Patio: valida límites, enteros, campos y fecha antes de acceder a la base', async () => {
  for (const changes of [
    { codigoLote: '   ' }, { codigoLote: 'a'.repeat(51) },
    { numeroPallets: 1000 }, { numeroPallets: 1.5 },
    { cantidad: 0 }, { cantidad: 2.5 }, { idCerveza: 0 },
    { fechaEnvasado: 'fecha inválida' }, { notaCalidad: 'a'.repeat(1001) },
  ]) await assert.rejects(createPatioIngreso(7, { ...input, ...changes }, {} as any),
    (error: any) => error.status === 400);
  for (const numeroPallets of [1, 999]) {
    assert.equal(patioIngresoSchema.safeParse({ ...input, numeroPallets, notaCalidad: '' }).success, true);
  }
});

test('ingreso de Patio: informa configuración ausente y conflictos de concurrencia', async () => {
  let transactions = 0;
  const db = {
    tipoCerveza: { findFirst: async () => ({ idCerveza: 4, nombreCerveza: 'Stout', vidaUtil: 120 }) },
    tipoEnvase: { findFirst: async () => ({ idEnvase: 2, nombreEnvase: 'Barril Euro', cantidadMaxima: 60 }) },
    bodega: { findFirst: async (): Promise<any> => null },
    $transaction: async () => { transactions++; throw new Prisma.PrismaClientKnownRequestError('Duplicado', { code: 'P2002', clientVersion: '5.22.0' }); },
  } as any;
  await assert.rejects(createPatioIngreso(7, input, db), (error: any) => error.status === 409 && /Patio/.test(error.message));
  assert.equal(transactions, 0);
  db.bodega.findFirst = async () => ({ idBodega: 3, nombre: 'Patio' });
  await assert.rejects(createPatioIngreso(7, input, db), (error: any) => error.status === 409 && /cambió durante el registro/.test(error.message));
  db.tipoCerveza.findFirst = async () => null;
  await assert.rejects(createPatioIngreso(7, input, db), (error: any) => error.status === 400);
  assert.equal(transactions, 1);
});

test('ingreso de Patio: el año del lote contiene solo dígitos, sin literales de Intl', () => {
  assert.match(anio, /^\d{2}$/);
  assert.equal(patioIngresoSchema.safeParse({ ...input, codigoLote: `${anio}-064` }).success, true);
  assert.equal(patioIngresoSchema.safeParse({ ...input, codigoLote: `’${anio}-064` }).success, false);
});

// HU-09 CA-03: el máximo por pallet sale de la BD (tipo_envase.cantidad_maxima), no del código.
const dbConMaximo = (cantidadMaxima: number) => {
  let creaciones = 0;
  const tx = {
    lote: { upsert: async ({ create }: any) => ({ idLote: 1, ...create }) },
    posicion: { upsert: async () => ({ idPosicion: 8 }) },
    pallet: { create: async () => ({ idPallet: ++creaciones }) },
    palletPosicion: { createMany: async () => {} }, auditoria: { createMany: async () => {} }, notaCalidad: { createMany: async () => {} },
  };
  return { creaciones: () => creaciones, db: {
    tipoCerveza: { findFirst: async () => ({ idCerveza: 4, nombreCerveza: 'Stout', vidaUtil: 180 }) },
    tipoEnvase: { findFirst: async () => ({ idEnvase: 2, nombreEnvase: 'Barril Slim', cantidadMaxima }) },
    bodega: { findFirst: async () => ({ idBodega: 3, nombre: 'El Patio' }) },
    $transaction: async (callback: any) => callback(tx),
  } as any };
};

test('HU09-CA-03: acepta el borde del máximo del envase y rechaza uno más indicando el campo', async () => {
  const ok = dbConMaximo(14);
  assert.equal((await createPatioIngreso(7, { ...input, cantidad: 14, numeroPallets: 1 }, ok.db)).rows.length, 1);
  const fuera = dbConMaximo(14);
  await assert.rejects(createPatioIngreso(7, { ...input, cantidad: 15 }, fuera.db),
    (error: any) => error.status === 400 && /cantidad: debe estar entre 1 y 14 para Barril Slim/.test(error.message));
  assert.equal(fuera.creaciones(), 0);
});

test('HU09-CA-03: nota de calidad de hasta 1000 caracteres; 1001 se rechaza indicando el campo', async () => {
  assert.equal(patioIngresoSchema.safeParse({ ...input, notaCalidad: 'a'.repeat(1000) }).success, true);
  await assert.rejects(createPatioIngreso(7, { ...input, notaCalidad: 'a'.repeat(1001) }, {} as any),
    (error: any) => error.status === 400 && /notaCalidad/.test(error.message));
});

test('HU09-CA-01: la fecha de envasado puede ser hoy o anterior, nunca futura', async () => {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
  const manana = new Date(Date.now() + 2 * 86400000).toISOString();
  assert.equal(patioIngresoSchema.safeParse({ ...input, fechaEnvasado: `${hoy}T12:00:00.000Z` }).success, true);
  assert.equal(patioIngresoSchema.safeParse({ ...input, fechaEnvasado: '2026-01-02T12:00:00.000Z' }).success, true);
  await assert.rejects(createPatioIngreso(7, { ...input, fechaEnvasado: manana }, {} as any),
    (error: any) => error.status === 400 && /fechaEnvasado: La fecha de envasado no puede ser futura/.test(error.message));
});

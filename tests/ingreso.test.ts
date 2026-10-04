import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPallet } from '../src/services/pallet.service';
import { ServiceError } from '../src/lib/service-error';

const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
const base = { cantidadCajas: 10, codigoLoteNuevo: '26-001', fechaProducida: hoy, estilo: 'Lager', envase: 'Barril', posicion: { row: 0, col: 3 } };

/** Cliente falso: torre B/A4 con `ocupados` pallets y un lote opcional ya existente. */
function cliente({ ocupados = 0, loteExistente = null as any, envaseTorre = 'Barril Euro' } = {}) {
  const escrito: Record<string, any[]> = { pallet: [], palletPosicion: [], movimiento: [], notaCalidad: [] };
  const tx = {
    usuario: { findUnique: async () => ({ estado: true }) },
    tipoCerveza: { findMany: async () => [{ idCerveza: 1, nombreCerveza: 'Lager', vidaUtil: 90 }, { idCerveza: 2, nombreCerveza: 'IPA', vidaUtil: 60 }] },
    tipoEnvase: { findMany: async () => [{ idEnvase: 7, nombreEnvase: 'Barril Euro' }, { idEnvase: 8, nombreEnvase: 'Caja Latas' }] },
    lote: { findUnique: async () => loteExistente },
    bodega: { findFirst: async () => ({ idBodega: 1 }) },
    posicion: { findMany: async () => [1, 2, 3, 4].map(nivel => ({ idPosicion: 100 + nivel, nivel })) },
    palletPosicion: {
      findMany: async () => Array.from({ length: ocupados }, () => ({ pallet: { tipoEnvase: { nombreEnvase: envaseTorre } } })),
      create: async ({ data }: any) => escrito.palletPosicion.push(data),
    },
    pallet: { create: async ({ data }: any) => { escrito.pallet.push(data); return { idPallet: 50, ...data }; } },
    movimiento: { create: async ({ data }: any) => escrito.movimiento.push(data) },
    notaCalidad: { create: async ({ data }: any) => escrito.notaCalidad.push(data) },
  };
  return { escrito, client: { $transaction: async (cb: any) => cb(tx) } as any };
}

const rechaza = (promesa: Promise<unknown>, status: number, mensaje: RegExp) =>
  assert.rejects(promesa, (e: unknown) => e instanceof ServiceError && e.status === status && mensaje.test(e.message));

test('ingreso: valida el formato del lote AA-NNN antes de escribir', async () => {
  for (const codigoLoteNuevo of ['2026-1', 'hola', '26-01', '26-0011', ' ']) {
    await rechaza(createPallet({ ...base, codigoLoteNuevo }, 1, cliente().client), 400, /AA-NNN/);
  }
});

test('ingreso: rechaza fechas de envasado futuras o inválidas', async () => {
  await rechaza(createPallet({ ...base, fechaProducida: '2999-01-01' }, 1, cliente().client), 400, /futura/);
  for (const fechaProducida of ['ayer', '2026-02-30', '']) {
    await rechaza(createPallet({ ...base, fechaProducida }, 1, cliente().client), 400, /fecha de envasado válida/);
  }
});

test('ingreso: crea el pallet en el primer nivel libre con movimiento y nota del autor', async () => {
  const { client, escrito } = cliente({ ocupados: 2 });
  const pallet = await createPallet({ ...base, nota: '  Sin novedades  ' }, 3, client);
  assert.deepEqual(pallet.posicion, { row: 0, col: 3, nivel: 3 });
  assert.equal(escrito.palletPosicion[0].idPosicion, 103);
  assert.equal(escrito.movimiento[0].idUsuario, 3);
  assert.equal(escrito.movimiento[0].idPosicionDestino, 103);
  assert.equal(escrito.notaCalidad[0].contenido, 'Sin novedades');
  assert.ok(escrito.pallet[0].lote.create, 'crea un lote nuevo');
});

test('ingreso: reutiliza un lote existente del mismo estilo y rechaza otro estilo', async () => {
  const loteLager = { idLote: 9, idCerveza: 1, fechaProducida: new Date('2026-09-01'), tipoCerveza: { nombreCerveza: 'Lager' } };
  const { client, escrito } = cliente({ loteExistente: loteLager });
  await createPallet(base, 1, client);
  assert.deepEqual(escrito.pallet[0].lote, { connect: { idLote: 9 } });
  assert.equal(escrito.pallet[0].fechaVencimiento.toISOString().slice(0, 10), '2026-11-30');
  const otroEstilo = cliente({ loteExistente: { ...loteLager, idCerveza: 2, tipoCerveza: { nombreCerveza: 'IPA' } } });
  await rechaza(createPallet(base, 1, otroEstilo.client), 409, /ya existe con el estilo IPA/);
  assert.equal(otroEstilo.escrito.pallet.length, 0);
});

test('ingreso: no permite niveles ocupados, torres llenas, latas apiladas ni zona incorrecta', async () => {
  await rechaza(createPallet({ ...base, posicion: { row: 0, col: 3, nivel: 1 } }, 1, cliente({ ocupados: 1 }).client), 409, /primer nivel libre ahora es el 2/);
  await rechaza(createPallet(base, 1, cliente({ ocupados: 4 }).client), 409, /llena/);
  await rechaza(createPallet({ ...base, envase: 'Lata', posicion: { row: 0, col: 0 } }, 1, cliente({ ocupados: 1, envaseTorre: 'Caja Latas' }).client), 409, /llena/);
  await rechaza(createPallet({ ...base, envase: 'Lata', posicion: { row: 0, col: 3 } }, 1, cliente().client), 400, /zona/);
});

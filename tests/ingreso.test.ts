import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calcularEstadoFueraDeFrio, calcularEstadoVencimiento, createPallet, diasParaVencer, horasRestantesFueraDeFrio, ubicarPallet,
} from '../src/services/pallet.service';
import { parametrosSchema } from '../src/schemas/config.schema';
import { ServiceError } from '../src/lib/service-error';
import { crearPalletSchema, hoyEnChile, ubicarPalletSchema, type CrearPalletInput } from '../src/schemas/pallet.schema';

const hoy = hoyEnChile();
const base: CrearPalletInput = { cantidadCajas: 10, codigoLoteNuevo: '26-001', fechaProducida: hoy, estilo: 'Lager', envase: 'Barril' };
const PATIO = 900;

interface Opciones {
  ocupados?: number; loteExistente?: any; envaseTorre?: string; parametros?: { clave: string; valor: string }[];
  /** Pallet que se va a ubicar: estado, envase y horas que lleva en el patio. */
  enPatio?: { estado?: string; envase?: string; horas?: number } | null;
}

/** Cliente falso: patio con una posición, torre A4 con `ocupados` pallets y un lote opcional ya existente. */
function cliente({ ocupados = 0, loteExistente = null, envaseTorre = 'Barril Euro', parametros = [], enPatio = null }: Opciones = {}) {
  const escrito: Record<string, any[]> = { pallet: [], palletPosicion: [], movimiento: [], notaCalidad: [], alerta: [], palletUpdate: [], posicionUpdate: [] };
  const llegada = new Date(Date.now() - (enPatio?.horas ?? 0) * 3600000);
  const tx = {
    usuario: { findUnique: async () => ({ estado: true }) },
    tipoCerveza: { findMany: async () => [{ idCerveza: 1, nombreCerveza: 'Lager', vidaUtil: 90 }, { idCerveza: 2, nombreCerveza: 'IPA', vidaUtil: 60 }] },
    tipoEnvase: { findMany: async () => [{ idEnvase: 7, nombreEnvase: 'Barril Euro' }, { idEnvase: 8, nombreEnvase: 'Caja Latas' }] },
    lote: { findUnique: async () => loteExistente },
    bodega: { findFirst: async () => ({ idBodega: 1, capacidad: 45 }), create: async () => ({ idBodega: 3 }) },
    parametro: { findMany: async ({ where }: any) => parametros.filter(p => where.clave.in ? where.clave.in.includes(p.clave) : p.clave.startsWith(where.clave.startsWith)) },
    posicion: {
      findMany: async () => [1, 2, 3, 4].map(nivel => ({ idPosicion: 100 + nivel, nivel })),
      upsert: async () => ({ idPosicion: PATIO }),
    },
    palletPosicion: {
      findMany: async () => Array.from({ length: ocupados }, () => ({ pallet: { tipoEnvase: { nombreEnvase: envaseTorre } } })),
      create: async ({ data }: any) => escrito.palletPosicion.push(data),
      update: async ({ data }: any) => escrito.posicionUpdate.push(data),
    },
    pallet: {
      create: async ({ data }: any) => { escrito.pallet.push(data); return { idPallet: 50, ...data }; },
      findUnique: async () => enPatio && {
        idPallet: 50, estado: enPatio.estado ?? 'PATIO', tipoEnvase: { nombreEnvase: enPatio.envase ?? 'Barril Euro' },
        posicionActual: { idPosicion: PATIO, cantidad: 16, fechaIngreso: llegada },
        lote: { tipoCerveza: { nombreCerveza: 'Lager', horasMaxFueraACamara: 24 } },
      },
      update: async ({ data }: any) => escrito.palletUpdate.push(data),
    },
    movimiento: { create: async ({ data }: any) => escrito.movimiento.push(data) },
    notaCalidad: { create: async ({ data }: any) => escrito.notaCalidad.push(data) },
    alerta: { create: async ({ data }: any) => escrito.alerta.push(data) },
  };
  return { escrito, client: { $transaction: async (cb: any) => cb(tx) } as any };
}

const rechaza = (promesa: Promise<unknown>, status: number, mensaje: RegExp) =>
  assert.rejects(promesa, (e: unknown) => e instanceof ServiceError && e.status === status && mensaje.test(e.message));

const errores = (datos: object) => {
  const result = crearPalletSchema.safeParse({ ...base, ...datos });
  return result.success ? '' : result.error.issues.map(issue => issue.message).join(' ');
};

test('esquema de ingreso: exige el lote con formato AA-NNN', () => {
  for (const codigoLoteNuevo of ['2026-1', 'hola', '26-01', '26-0011', ' ']) assert.match(errores({ codigoLoteNuevo }), /AA-NNN/);
  assert.equal(errores({ codigoLoteNuevo: ' 26-001 ' }), '');
});

test('esquema de ingreso: rechaza fechas de envasado futuras o inválidas', () => {
  assert.match(errores({ fechaProducida: '2999-01-01' }), /futura/);
  for (const fechaProducida of ['ayer', '2026-02-30', '']) assert.match(errores({ fechaProducida }), /fecha de envasado válida/);
  assert.equal(crearPalletSchema.parse({ ...base, fechaProducida: '2026-09-30T00:00:00.000Z' }).fechaProducida, '2026-09-30');
});

test('esquemas: la posición del ingreso es opcional; ubicar exige una celda de la grilla', () => {
  assert.equal(errores({ posicion: { row: 0, col: 3 } }), '');
  assert.match(errores({ posicion: { row: 4, col: 0 } }), /posición seleccionada no existe/);
  assert.notEqual(errores({ extra: true }), '');
  assert.equal(ubicarPalletSchema.safeParse({ posicion: { row: 4, col: 0 } }).success, false);
  assert.equal(ubicarPalletSchema.safeParse({ posicion: { row: 0, col: 3, nivel: 2 } }).success, true);
});

test('ingreso: registra el pallet en el patio con la hora de llegada, movimiento y nota del autor', async () => {
  const { client, escrito } = cliente();
  const antes = Date.now();
  // El controlador entrega al servicio los datos ya normalizados por el esquema.
  const pallet = await createPallet(crearPalletSchema.parse({ ...base, nota: '  Sin novedades  ' }), 3, client);
  assert.equal(pallet.estado, 'PATIO');
  assert.equal(escrito.palletPosicion[0].idPosicion, PATIO);
  assert.ok(escrito.palletPosicion[0].fechaIngreso.getTime() >= antes, 'el plazo fuera de frío corre desde ahora');
  assert.deepEqual([escrito.movimiento[0].idUsuario, escrito.movimiento[0].idPosicionDestino], [3, PATIO]);
  assert.equal(escrito.notaCalidad[0].contenido, 'Sin novedades');
  assert.ok(escrito.pallet[0].lote.create, 'crea un lote nuevo');
});

test('ingreso directo a la cámara: primer nivel libre de la torre, sin pasar por el patio', async () => {
  const { client, escrito } = cliente({ ocupados: 2 });
  const pallet = await createPallet({ ...base, posicion: { row: 0, col: 3 } }, 3, client);
  assert.equal(pallet.estado, 'EN_CAMARA');
  assert.deepEqual((pallet as any).posicion, { row: 0, col: 3, nivel: 3 });
  assert.equal(escrito.palletPosicion[0].idPosicion, 103);
  assert.equal(escrito.movimiento[0].idPosicionDestino, 103);
  await rechaza(createPallet({ ...base, posicion: { row: 0, col: 3, nivel: 1 } }, 1, cliente({ ocupados: 1 }).client), 409, /primer nivel libre ahora es el 2/);
  await rechaza(createPallet({ ...base, posicion: { row: 0, col: 3 } }, 1, cliente({ ocupados: 4 }).client), 409, /llena/);
  await rechaza(createPallet({ ...base, envase: 'Lata', posicion: { row: 0, col: 3 } }, 1, cliente().client), 400, /zona/);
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

test('ingreso: aplica la cantidad máxima del envase (US-15, DPO-009)', async () => {
  await rechaza(createPallet({ ...base, cantidadCajas: 17 }, 1, cliente().client), 400, /máxima por pallet de Barril Euro es 16/);
  await createPallet({ ...base, cantidadCajas: 16 }, 1, cliente().client);
  await createPallet({ ...base, cantidadCajas: 20 }, 1, cliente({ parametros: [{ clave: 'CONFIG_ENVASE_MAX_7', valor: '20' }] }).client);
});

test('ubicar: pasa el pallet del patio al primer nivel libre de la torre con su movimiento', async () => {
  const { client, escrito } = cliente({ ocupados: 2, enPatio: { horas: 3 } });
  const result = await ubicarPallet(50, { posicion: { row: 0, col: 3 } }, 4, client);
  assert.deepEqual(result.posicion, { row: 0, col: 3, nivel: 3 });
  assert.equal(escrito.palletUpdate[0].estado, 'EN_CAMARA');
  assert.equal(escrito.posicionUpdate[0].idPosicion, 103);
  assert.deepEqual([escrito.movimiento[0].idUsuario, escrito.movimiento[0].idPosicionOrigen, escrito.movimiento[0].idPosicionDestino], [4, PATIO, 103]);
  assert.equal(escrito.alerta.length, 0, 'entró a tiempo: no deja constancia');
});

test('ubicar: deja constancia permanente si superó el plazo fuera de frío (RN-029)', async () => {
  const { client, escrito } = cliente({ enPatio: { horas: 30 } });
  const result = await ubicarPallet(50, { posicion: { row: 0, col: 3 } }, 1, client);
  assert.equal(result.excedioFueraDeFrio, true);
  assert.equal(escrito.alerta[0].tipoAlerta, 'FUERA_DE_FRIO');
  assert.match(escrito.alerta[0].mensaje, /plazo de Lager es 24 h/);
});

test('ubicar: rechaza pallets fuera del patio, torres llenas, latas apiladas, zona incorrecta y niveles configurados', async () => {
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 3 } }, 1, cliente().client), 404, /ya no existe/);
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 3 } }, 1, cliente({ enPatio: { estado: 'EN_CAMARA' } }).client), 409, /ya no está en el patio/);
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 3, nivel: 1 } }, 1, cliente({ ocupados: 1, enPatio: {} }).client), 409, /primer nivel libre ahora es el 2/);
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 3 } }, 1, cliente({ ocupados: 4, enPatio: {} }).client), 409, /llena/);
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 0 } }, 1, cliente({ ocupados: 1, envaseTorre: 'Caja Latas', enPatio: { envase: 'Caja Latas' } }).client), 409, /llena/);
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 0 } }, 1, cliente({ enPatio: {} }).client), 400, /zona/);
  const dosNiveles = [{ clave: 'MAX_NIVELES_BARRIL', valor: '2' }];
  await rechaza(ubicarPallet(50, { posicion: { row: 0, col: 3 } }, 1, cliente({ ocupados: 2, parametros: dosNiveles, enPatio: {} }).client), 409, /llena/);
});

test('alertas: Vencimiento en días y Fuera de frío en horas, con umbrales configurables (RN-008)', () => {
  const vence = new Date('2026-10-12T00:00:00.000Z');
  assert.equal(diasParaVencer(vence, '2026-10-05'), 7);
  assert.equal(diasParaVencer(vence, '2026-10-13'), -1);
  const umbrales = { vencimientoCriticoDias: 7, vencimientoPreventivoDias: 14, fueraDeFrioCriticoHoras: 6, fueraDeFrioPreventivoHoras: 12 };
  assert.equal(calcularEstadoVencimiento(7, umbrales), 'Crítico');
  assert.equal(calcularEstadoVencimiento(8, umbrales), 'Preventivo');
  assert.equal(calcularEstadoVencimiento(15, umbrales), 'Óptimo');
  const ahora = new Date('2026-10-05T12:00:00Z');
  const hace = (h: number) => new Date(ahora.getTime() - h * 3600000);
  // Lager (24 h) registrado hace 19 h: 5 h restantes → Crítico; Stout (72 h) hace 62 h: 10 h → Preventivo.
  assert.equal(calcularEstadoFueraDeFrio(horasRestantesFueraDeFrio(hace(19), 24, ahora), umbrales), 'Crítico');
  assert.equal(calcularEstadoFueraDeFrio(horasRestantesFueraDeFrio(hace(62), 72, ahora), umbrales), 'Preventivo');
  assert.equal(calcularEstadoFueraDeFrio(horasRestantesFueraDeFrio(hace(2), 24, ahora), umbrales), 'Óptimo');
  const validos = { ...umbrales, maxNivelesTorre: 4, capacidadCamara: 45 };
  assert.equal(parametrosSchema.safeParse(validos).success, true);
  assert.equal(parametrosSchema.safeParse({ ...validos, vencimientoCriticoDias: 14, vencimientoPreventivoDias: 7 }).success, false);
  assert.equal(parametrosSchema.safeParse({ ...validos, fueraDeFrioCriticoHoras: 12 }).success, false);
  assert.equal(parametrosSchema.safeParse({ ...validos, maxNivelesTorre: 5 }).success, false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcularEstadoVencimiento, createPallet, diasParaVencer } from '../src/services/pallet.service';
import { parametrosSchema } from '../src/schemas/config.schema';
import { ServiceError } from '../src/lib/service-error';
import { crearPalletSchema, hoyEnChile, type CrearPalletInput } from '../src/schemas/pallet.schema';

const hoy = hoyEnChile();
const base: CrearPalletInput = { cantidadCajas: 10, codigoLoteNuevo: '26-001', fechaProducida: hoy, estilo: 'Lager', envase: 'Barril', posicion: { row: 0, col: 3 } };

/** Cliente falso: torre B/A4 con `ocupados` pallets y un lote opcional ya existente. */
function cliente({ ocupados = 0, loteExistente = null as any, envaseTorre = 'Barril Euro', parametros = [] as { clave: string; valor: string }[] } = {}) {
  const escrito: Record<string, any[]> = { pallet: [], palletPosicion: [], movimiento: [], notaCalidad: [] };
  const tx = {
    usuario: { findUnique: async () => ({ estado: true }) },
    tipoCerveza: { findMany: async () => [{ idCerveza: 1, nombreCerveza: 'Lager', vidaUtil: 90 }, { idCerveza: 2, nombreCerveza: 'IPA', vidaUtil: 60 }] },
    tipoEnvase: { findMany: async () => [{ idEnvase: 7, nombreEnvase: 'Barril Euro' }, { idEnvase: 8, nombreEnvase: 'Caja Latas' }] },
    lote: { findUnique: async () => loteExistente },
    bodega: { findFirst: async () => ({ idBodega: 1, capacidad: 45 }) },
    parametro: { findMany: async ({ where }: any) => parametros.filter(p => where.clave.in ? where.clave.in.includes(p.clave) : p.clave.startsWith(where.clave.startsWith)) },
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

test('esquema de ingreso: rechaza posiciones fuera de la grilla y campos desconocidos', () => {
  assert.match(errores({ posicion: { row: 4, col: 0 } }), /posición seleccionada no existe/);
  assert.notEqual(errores({ extra: true }), '');
});

test('ingreso: crea el pallet en el primer nivel libre con movimiento y nota del autor', async () => {
  const { client, escrito } = cliente({ ocupados: 2 });
  // El controlador entrega al servicio los datos ya normalizados por el esquema.
  const pallet = await createPallet(crearPalletSchema.parse({ ...base, nota: '  Sin novedades  ' }), 3, client);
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

test('ingreso: aplica la cantidad máxima del envase y los niveles configurados (US-15)', async () => {
  // Barril Euro admite 16 por defecto (DPO-009) y se puede cambiar en Configuración.
  await rechaza(createPallet({ ...base, cantidadCajas: 17 }, 1, cliente().client), 400, /máxima por pallet de Barril Euro es 16/);
  await createPallet({ ...base, cantidadCajas: 16 }, 1, cliente().client);
  const ampliado = cliente({ parametros: [{ clave: 'CONFIG_ENVASE_MAX_7', valor: '20' }] });
  await createPallet({ ...base, cantidadCajas: 20 }, 1, ampliado.client);
  // Con 2 niveles por torre, el tercero ya no se acepta.
  const dosNiveles = [{ clave: 'MAX_NIVELES_BARRIL', valor: '2' }];
  await rechaza(createPallet(base, 1, cliente({ ocupados: 2, parametros: dosNiveles }).client), 409, /llena/);
  await createPallet(base, 1, cliente({ ocupados: 1, parametros: dosNiveles }).client);
});

test('alerta Vencimiento: días al vencimiento y umbrales configurables (US-21)', () => {
  const vence = new Date('2026-10-12T00:00:00.000Z');
  assert.equal(diasParaVencer(vence, '2026-10-05'), 7);
  assert.equal(diasParaVencer(vence, '2026-10-13'), -1);
  const umbrales = { vencimientoCriticoDias: 7, vencimientoPreventivoDias: 14 };
  assert.equal(calcularEstadoVencimiento(7, umbrales), 'Crítico');
  assert.equal(calcularEstadoVencimiento(8, umbrales), 'Preventivo');
  assert.equal(calcularEstadoVencimiento(15, umbrales), 'Óptimo');
  assert.equal(calcularEstadoVencimiento(8, { vencimientoCriticoDias: 10, vencimientoPreventivoDias: 20 }), 'Crítico');
  assert.equal(parametrosSchema.safeParse({ vencimientoCriticoDias: 14, vencimientoPreventivoDias: 7, maxNivelesTorre: 4, capacidadCamara: 45 }).success, false);
  assert.equal(parametrosSchema.safeParse({ vencimientoCriticoDias: 7, vencimientoPreventivoDias: 14, maxNivelesTorre: 5, capacidadCamara: 45 }).success, false);
});

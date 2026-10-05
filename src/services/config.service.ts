import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { alertSchema, type EnvaseInput, type CervezaInput, type AlertaInput, type ParametrosInput } from '../schemas/config.schema';

type Db = PrismaClient | Prisma.TransactionClient;

// ── Envases y su cantidad máxima por pallet (DPO-009) ────────────────────────

const envaseMaxPrefix = 'CONFIG_ENVASE_MAX_';
const normalizar = (valor: string) => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Valores del cliente: 72 cajas de latas, 16 barriles Euro, 15 Slim y 9 petainers. */
function cantidadMaximaPredeterminada(nombreEnvase: string) {
  const nombre = normalizar(nombreEnvase);
  if (nombre.includes('lata')) return 72;
  if (nombre.includes('euro')) return 16;
  if (nombre.includes('slim')) return 15;
  if (nombre.includes('petainer')) return 9;
  return 60;
}

async function conCantidadMaxima<T extends { idEnvase: number; nombreEnvase: string }>(rows: T[], db: Db = prisma) {
  const guardadas = await db.parametro.findMany({ where: { clave: { startsWith: envaseMaxPrefix } } });
  return rows.map(row => ({
    ...row,
    cantidadMaxima: Number(guardadas.find(p => p.clave === `${envaseMaxPrefix}${row.idEnvase}`)?.valor ?? cantidadMaximaPredeterminada(row.nombreEnvase)),
  }));
}

export async function listEnvases() {
  return conCantidadMaxima(await prisma.tipoEnvase.findMany({ orderBy: { nombreEnvase: 'asc' } }));
}

/**
 * El formulario de ingreso solo distingue Lata y Barril (H-07): cada uno se registra con el
 * primer envase activo de ese tipo. El ingreso y los parámetros usan esta misma regla.
 */
export function resolverEnvase<T extends { nombreEnvase: string }>(envases: T[], tipo: string) {
  const lata = normalizar(tipo) === 'lata';
  return envases.find(e => lata ? normalizar(e.nombreEnvase).includes('lata') : normalizar(e.nombreEnvase).includes('barril'));
}

export async function envasesActivos(db: Db = prisma) {
  return conCantidadMaxima(await db.tipoEnvase.findMany({ where: { activo: true }, orderBy: { idEnvase: 'asc' } }), db);
}

const colorPrefix = 'CONFIG_CERVEZA_COLOR_';
const defaultColors: Record<string, string> = { lager: '#60a5fa', ipa: '#4ade80', ambar: '#fbbf24', stout: '#c084fc' };
function defaultColor(name: string) {
  const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const options = ['#22d3ee', '#fb7185', '#fb923c', '#a3e635', '#818cf8'];
  return defaultColors[key] ?? options[Array.from(key).reduce((sum, c) => sum + c.charCodeAt(0), 0) % options.length];
}
export async function listCervezas(activeOnly = false) {
  const [rows, colors] = await Promise.all([
    prisma.tipoCerveza.findMany({ where: activeOnly ? { activo: true } : undefined, orderBy: { nombreCerveza: 'asc' } }),
    prisma.parametro.findMany({ where: { clave: { startsWith: colorPrefix } } }),
  ]);
  return rows.map(row => ({ ...row, color: colors.find(c => c.clave === `${colorPrefix}${row.idCerveza}`)?.valor ?? defaultColor(row.nombreCerveza) }));
}
export async function listColoresCervezas() {
  return (await listCervezas()).map(({ nombreCerveza, color }) => ({ nombreCerveza, color }));
}

export async function saveEnvase(input: EnvaseInput, id?: number) {
  const { cantidadMaxima, ...data } = input;
  return prisma.$transaction(async tx => {
    const row = id === undefined
      ? await tx.tipoEnvase.create({ data })
      : await tx.tipoEnvase.update({ where: { idEnvase: id }, data });
    if (cantidadMaxima !== undefined) {
      const clave = `${envaseMaxPrefix}${row.idEnvase}`;
      const parameter = { valor: String(cantidadMaxima), tipoDato: 'integer', fechaActualizacion: new Date() };
      await tx.parametro.upsert({ where: { clave }, create: { clave, ...parameter }, update: parameter });
    }
    return (await conCantidadMaxima([row], tx))[0];
  });
}

export async function saveCerveza(input: CervezaInput, id?: number) {
  const { color: selectedColor, ...data } = input;
  return prisma.$transaction(async tx => {
    const row = id === undefined
      ? await tx.tipoCerveza.create({ data })
      : await tx.tipoCerveza.update({ where: { idCerveza: id }, data });
    const clave = `${colorPrefix}${row.idCerveza}`;
    const previous = selectedColor === undefined ? await tx.parametro.findUnique({ where: { clave } }) : null;
    const color = selectedColor ?? previous?.valor ?? defaultColor(row.nombreCerveza);
    const parameter = { valor: color, tipoDato: 'color', fechaActualizacion: new Date() };
    await tx.parametro.upsert({ where: { clave }, create: { clave, ...parameter }, update: parameter });
    return { ...row, color };
  });
}

// Catálogo de reglas; no evalúa alertas ni modifica otros parámetros operativos.
const prefix = 'CONFIG_ALERTA_';
export async function listAlertas() {
  const rows = await prisma.parametro.findMany({ where: { clave: { startsWith: prefix } }, orderBy: { clave: 'asc' } });
  const stored = rows.map(row => ({ ...alertSchema.parse(JSON.parse(row.valor)), clave: row.clave }));
  return stored;
}

export async function saveAlerta(input: AlertaInput, existingKey?: string) {
  const clave = existingKey === undefined ? `${prefix}${randomUUID()}` : existingKey;
  if (!clave.startsWith(prefix) || clave.length > 100) throw new ServiceError('Identificador de alerta inválido.', 400);
  const data = { tipoDato: 'json', valor: JSON.stringify(input), fechaActualizacion: new Date() };
  if (existingKey !== undefined) {
    await prisma.parametro.update({ where: { clave }, data });
  } else {
    await prisma.parametro.upsert({ where: { clave }, create: { clave, ...data }, update: data });
  }
  return { clave, ...input };
}

export async function setEstado(resource: 'envases' | 'cervezas' | 'alertas', id: string, activo: boolean) {
  if (resource === 'envases') return (await conCantidadMaxima([await prisma.tipoEnvase.update({ where: { idEnvase: Number(id) }, data: { activo } })]))[0];
  if (resource === 'cervezas') {
    const row = await prisma.tipoCerveza.update({ where: { idCerveza: Number(id) }, data: { activo } });
    const colors = await prisma.parametro.findMany({ where: { clave: `${colorPrefix}${row.idCerveza}` } });
    return { ...row, color: colors[0]?.valor ?? defaultColor(row.nombreCerveza) };
  }
  return prisma.$transaction(async tx => {
    const row = await tx.parametro.findUnique({ where: { clave: id } });
    if (!row) throw new ServiceError('La alerta ya no existe. Actualice la página.', 404);
    const data = alertSchema.parse({ ...JSON.parse(row.valor), activo });
    await tx.parametro.update({ where: { clave: id }, data: { valor: JSON.stringify(data), fechaActualizacion: new Date() } });
    return { clave: id, ...data };
  });
}

// ── Parámetros de operación (DPO-010, RN-008) ────────────────────────────────
// Se guardan en `parametro`; si una clave falta se usan los valores acordados con el cliente.

const CLAVES = {
  vencimientoCriticoDias: 'ALERTA_VENCIMIENTO_CRITICO_DIAS',
  vencimientoPreventivoDias: 'ALERTA_VENCIMIENTO_PREVENTIVO_DIAS',
  // Alerta Fuera de frío del patio (RN-008): horas restantes del plazo.
  fueraDeFrioCriticoHoras: 'ALERTA_CRITICA_HORAS',
  fueraDeFrioPreventivoHoras: 'ALERTA_PREVENTIVA_HORAS',
  maxNivelesTorre: 'MAX_NIVELES_BARRIL',
} as const;
export const PARAMETROS_PREDETERMINADOS: ParametrosInput = {
  vencimientoCriticoDias: 7, vencimientoPreventivoDias: 14, fueraDeFrioCriticoHoras: 6, fueraDeFrioPreventivoHoras: 12, maxNivelesTorre: 4, capacidadCamara: 45,
};

/** Umbrales y capacidades vigentes; se puede leer dentro de una transacción. */
export async function getParametros(db: Db = prisma): Promise<ParametrosInput> {
  const [rows, camara] = await Promise.all([
    db.parametro.findMany({ where: { clave: { in: Object.values(CLAVES) } } }),
    db.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' }, select: { capacidad: true } }),
  ]);
  const leer = (campo: keyof typeof CLAVES) => {
    const valor = Number(rows.find(r => r.clave === CLAVES[campo])?.valor);
    return Number.isInteger(valor) ? valor : PARAMETROS_PREDETERMINADOS[campo];
  };
  return {
    vencimientoCriticoDias: leer('vencimientoCriticoDias'),
    vencimientoPreventivoDias: leer('vencimientoPreventivoDias'),
    fueraDeFrioCriticoHoras: leer('fueraDeFrioCriticoHoras'),
    fueraDeFrioPreventivoHoras: leer('fueraDeFrioPreventivoHoras'),
    maxNivelesTorre: leer('maxNivelesTorre'),
    capacidadCamara: camara ? Number(camara.capacidad) : PARAMETROS_PREDETERMINADOS.capacidadCamara,
  };
}

/** Lo que la interfaz necesita para calcular alertas y validar el ingreso, para cualquier usuario. */
export async function getParametrosOperacion() {
  const [parametros, envases, reglas] = await Promise.all([getParametros(), envasesActivos(), listAlertas()]);
  const cantidadMaximaPorEnvase = Object.fromEntries(['Lata', 'Barril'].map(tipo => [tipo, resolverEnvase(envases, tipo)?.cantidadMaxima ?? null]));
  return { ...parametros, cantidadMaximaPorEnvase, reglas: reglas.filter(regla => regla.activo) };
}

export async function saveParametros(input: ParametrosInput) {
  return prisma.$transaction(async tx => {
    const camara = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' }, select: { idBodega: true } });
    if (!camara) throw new ServiceError('No se encontró la cámara principal.', 404);
    const fechaActualizacion = new Date();
    for (const campo of Object.keys(CLAVES) as (keyof typeof CLAVES)[]) {
      const clave = CLAVES[campo];
      const data = { valor: String(input[campo]), tipoDato: 'integer', fechaActualizacion };
      await tx.parametro.upsert({ where: { clave }, create: { clave, ...data }, update: data });
    }
    await tx.bodega.update({ where: { idBodega: camara.idBodega }, data: { capacidad: input.capacidadCamara } });
    return getParametros(tx);
  });
}

import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { alertSchema, type EnvaseInput, type CervezaInput, type AlertaInput } from '../schemas/config.schema';

export function listEnvases(activeOnly = false) {
  return prisma.tipoEnvase.findMany({ where: activeOnly ? { activo: true } : undefined, orderBy: { nombreEnvase: 'asc' } });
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
  const palette = new Map(colors.map(c => [c.clave, c.valor]));
  return rows.map(row => ({ ...row, color: palette.get(`${colorPrefix}${row.idCerveza}`) ?? defaultColor(row.nombreCerveza) }));
}
export async function listColoresCervezas() {
  return (await listCervezas()).map(({ nombreCerveza, color }) => ({ nombreCerveza, color }));
}

export function saveEnvase(data: EnvaseInput, id?: number) {
  return id === undefined
    ? prisma.tipoEnvase.create({ data })
    : prisma.tipoEnvase.update({ where: { idEnvase: id }, data });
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

// Catálogo de reglas de alerta (stock mínimo/máximo evaluados dinámicamente en /config/alertas-stock).
const prefix = 'CONFIG_ALERTA_';
export async function listAlertas() {
  const rows = await prisma.parametro.findMany({ where: { clave: { startsWith: prefix } }, orderBy: { clave: 'asc' } });
  const parsedRows = rows.map(row => ({ ...alertSchema.parse(JSON.parse(row.valor)), clave: row.clave }));
  const needsCervezas = parsedRows.some(r => r.idCerveza != null);
  const needsEnvases = parsedRows.some(r => r.idEnvase != null);
  const [cervezas, envases] = await Promise.all([
    needsCervezas ? prisma.tipoCerveza.findMany({ select: { idCerveza: true, nombreCerveza: true } }) : Promise.resolve([]),
    needsEnvases ? prisma.tipoEnvase.findMany({ select: { idEnvase: true, nombreEnvase: true } }) : Promise.resolve([]),
  ]);
  const cervezaMap = new Map(cervezas.map(c => [c.idCerveza, c.nombreCerveza]));
  const envaseMap = new Map(envases.map(e => [e.idEnvase, e.nombreEnvase]));
  return parsedRows.map(row => ({
    ...row,
    idCerveza: row.idCerveza ?? null,
    idEnvase: row.idEnvase ?? null,
    nombreCerveza: row.idCerveza != null ? (cervezaMap.get(row.idCerveza) ?? null) : null,
    nombreEnvase: row.idEnvase != null ? (envaseMap.get(row.idEnvase) ?? null) : null,
  }));
}

export async function saveAlerta(input: AlertaInput, existingKey?: string) {
  const clave = existingKey === undefined ? `${prefix}${randomUUID()}` : existingKey;
  if (!clave.startsWith(prefix) || clave.length > 100) throw new ServiceError('Identificador de alerta inválido.', 400);
  const esStock = input.tipo === 'STOCK_MINIMO' || input.tipo === 'STOCK_MAXIMO';
  const idCerveza = esStock ? (input.idCerveza ?? null) : null;
  const idEnvase = esStock ? (input.idEnvase ?? null) : null;

  let nombreCerveza: string | null = null;
  let nombreEnvase: string | null = null;
  if (idCerveza !== null) {
    const cerveza = await prisma.tipoCerveza.findUnique({ where: { idCerveza }, select: { nombreCerveza: true } });
    if (!cerveza) throw new ServiceError('El estilo de cerveza seleccionado no existe.', 400);
    nombreCerveza = cerveza.nombreCerveza;
  }
  if (idEnvase !== null) {
    const envase = await prisma.tipoEnvase.findUnique({ where: { idEnvase }, select: { nombreEnvase: true } });
    if (!envase) throw new ServiceError('El tipo de envase seleccionado no existe.', 400);
    nombreEnvase = envase.nombreEnvase;
  }

  const storedPayload: Record<string, unknown> = {
    nombre: input.nombre,
    tipo: input.tipo,
    valor: input.valor,
    orden: input.orden,
    activo: input.activo,
  };
  if (idCerveza !== null) storedPayload.idCerveza = idCerveza;
  if (idEnvase !== null) storedPayload.idEnvase = idEnvase;

  const valorJson = JSON.stringify(storedPayload);
  if (valorJson.length > 255) throw new ServiceError('El nombre de la alerta es demasiado largo para guardarlo.', 400);

  const data = { tipoDato: 'json', valor: valorJson, fechaActualizacion: new Date() };
  if (existingKey !== undefined) {
    await prisma.parametro.update({ where: { clave }, data });
  } else {
    await prisma.parametro.upsert({ where: { clave }, create: { clave, ...data }, update: data });
  }
  return { clave, ...input, idCerveza, idEnvase, nombreCerveza, nombreEnvase };
}

export async function setEstado(resource: 'envases' | 'cervezas' | 'alertas', id: string, activo: boolean) {
  if (resource === 'envases') return prisma.tipoEnvase.update({ where: { idEnvase: Number(id) }, data: { activo } });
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
    const [cerveza, envase] = await Promise.all([
      data.idCerveza != null ? prisma.tipoCerveza.findUnique({ where: { idCerveza: data.idCerveza }, select: { nombreCerveza: true } }) : Promise.resolve(null),
      data.idEnvase != null ? prisma.tipoEnvase.findUnique({ where: { idEnvase: data.idEnvase }, select: { nombreEnvase: true } }) : Promise.resolve(null),
    ]);
    return {
      clave: id,
      ...data,
      idCerveza: data.idCerveza ?? null,
      idEnvase: data.idEnvase ?? null,
      nombreCerveza: cerveza?.nombreCerveza ?? null,
      nombreEnvase: envase?.nombreEnvase ?? null,
    };
  });
}

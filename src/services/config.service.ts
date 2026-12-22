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
  const key = name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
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

export async function saveEnvase(idUsuario: number, data: EnvaseInput, id?: number) {
  const row = id === undefined
    ? await prisma.tipoEnvase.create({ data })
    : await prisma.tipoEnvase.update({ where: { idEnvase: id }, data });
  // HU-19 (CA-01): registrar el alta o la edición del envase en la bitácora.
  await prisma.auditoria.create({
    data: {
      idUsuario,
      accion: id === undefined ? 'CREAR' : 'EDITAR',
      entidad: 'tipo_envase',
      idEntidad: row.idEnvase,
      fechaHora: new Date(),
    },
  });
  return row;
}

export async function saveCerveza(idUsuario: number, input: CervezaInput, id?: number) {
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
    // HU-19 (CA-01): registrar el alta o la edición de la cerveza en la bitácora.
    await tx.auditoria.create({
      data: {
        idUsuario,
        accion: id === undefined ? 'CREAR' : 'EDITAR',
        entidad: 'tipo_cerveza',
        idEntidad: row.idCerveza,
        fechaHora: new Date(),
      },
    });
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

export async function saveAlerta(idUsuario: number, input: AlertaInput, existingKey?: string) {
  const clave = existingKey === undefined ? `${prefix}${randomUUID()}` : existingKey;
  if (!clave.startsWith(prefix) || clave.length > 100) throw new ServiceError('Identificador de alerta inválido.', 400);
  const data = { tipoDato: 'json', valor: JSON.stringify(input), fechaActualizacion: new Date() };
  if (existingKey !== undefined) {
    await prisma.parametro.update({ where: { clave }, data });
  } else {
    await prisma.parametro.upsert({ where: { clave }, create: { clave, ...data }, update: data });
  }
  // HU-19 (CA-01): registrar el alta o la edición de la regla de alerta en la bitácora.
  await prisma.auditoria.create({
    data: {
      idUsuario,
      accion: existingKey === undefined ? 'CREAR' : 'EDITAR',
      entidad: 'alerta',
      fechaHora: new Date(),
    },
  });
  return { clave, ...input };
}

export async function setEstado(idUsuario: number, resource: 'envases' | 'cervezas' | 'alertas', id: string, activo: boolean) {
  const accion = activo ? 'ACTIVAR' : 'DESACTIVAR';
  if (resource === 'envases') {
    const row = await prisma.tipoEnvase.update({ where: { idEnvase: Number(id) }, data: { activo } });
    // HU-19 (CA-01): registrar el cambio de estado del envase en la bitácora.
    await prisma.auditoria.create({ data: { idUsuario, accion, entidad: 'tipo_envase', idEntidad: row.idEnvase, fechaHora: new Date() } });
    return row;
  }
  if (resource === 'cervezas') {
    const row = await prisma.tipoCerveza.update({ where: { idCerveza: Number(id) }, data: { activo } });
    const colors = await prisma.parametro.findMany({ where: { clave: `${colorPrefix}${row.idCerveza}` } });
    // HU-19 (CA-01): registrar el cambio de estado de la cerveza en la bitácora.
    await prisma.auditoria.create({ data: { idUsuario, accion, entidad: 'tipo_cerveza', idEntidad: row.idCerveza, fechaHora: new Date() } });
    return { ...row, color: colors[0]?.valor ?? defaultColor(row.nombreCerveza) };
  }
  return prisma.$transaction(async tx => {
    const row = await tx.parametro.findUnique({ where: { clave: id } });
    if (!row) throw new ServiceError('La alerta ya no existe. Actualice la página.', 404);
    const data = alertSchema.parse({ ...JSON.parse(row.valor), activo });
    await tx.parametro.update({ where: { clave: id }, data: { valor: JSON.stringify(data), fechaActualizacion: new Date() } });
    // HU-19 (CA-01): registrar el cambio de estado de la regla de alerta en la bitácora.
    await tx.auditoria.create({ data: { idUsuario, accion, entidad: 'alerta', fechaHora: new Date() } });
    return { clave: id, ...data };
  });
}
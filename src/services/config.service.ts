import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { alertSchema, type EnvaseInput, type CervezaInput, type AlertaInput } from '../schemas/config.schema';

export async function listPermisos() {
  const [permisos, cargos] = await Promise.all([
    prisma.permiso.findMany({ orderBy: { idPermiso: 'asc' } }),
    prisma.tipoUsuario.findMany({ orderBy: { nombreTipo: 'asc' }, include: { permisos: true } }),
  ]);
  return {
    permisos: permisos.map(p => ({ idPermiso: p.idPermiso, nombre: p.descripcion ?? p.nombrePermiso })),
    cargos: cargos.map(c => ({ idTipoUsuario: c.idTipoUsuario, nombre: c.nombreTipo, permisos: c.permisos.map(p => p.idPermiso) })),
  };
}

export async function setPermiso(idTipoUsuario: number, idPermiso: number, activo: boolean) {
  const [cargo, permiso] = await Promise.all([
    prisma.tipoUsuario.findUnique({ where: { idTipoUsuario } }),
    prisma.permiso.findUnique({ where: { idPermiso } }),
  ]);
  if (!cargo || !permiso) throw new ServiceError('El cargo o el permiso ya no existe. Actualice la página.', 404);
  const clave = { idTipoUsuario, idPermiso };
  if (activo) await prisma.tipoUsuarioPermiso.upsert({ where: { idTipoUsuario_idPermiso: clave }, create: clave, update: {} });
  else await prisma.tipoUsuarioPermiso.deleteMany({ where: clave });
  return { ...clave, activo };
}

export function listEnvases() {
  return prisma.tipoEnvase.findMany({ orderBy: { nombreEnvase: 'asc' } });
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
    return { clave: id, ...data };
  });
}

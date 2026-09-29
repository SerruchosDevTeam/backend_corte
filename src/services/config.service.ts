import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { alertSchema, type EnvaseInput, type CervezaInput, type AlertaInput } from '../schemas/config.schema';

export function listEnvases() {
  return prisma.tipoEnvase.findMany({ orderBy: { nombreEnvase: 'asc' } });
}

export function listCervezas() {
  return prisma.tipoCerveza.findMany({ orderBy: { nombreCerveza: 'asc' } });
}

export function saveEnvase(data: EnvaseInput, id?: number) {
  return id === undefined
    ? prisma.tipoEnvase.create({ data })
    : prisma.tipoEnvase.update({ where: { idEnvase: id }, data });
}

export function saveCerveza(data: CervezaInput, id?: number) {
  return id === undefined
    ? prisma.tipoCerveza.create({ data })
    : prisma.tipoCerveza.update({ where: { idCerveza: id }, data });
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
  if (resource === 'cervezas') return prisma.tipoCerveza.update({ where: { idCerveza: Number(id) }, data: { activo } });
  return prisma.$transaction(async tx => {
    const row = await tx.parametro.findUnique({ where: { clave: id } });
    if (!row) throw new ServiceError('La alerta ya no existe. Actualice la página.', 404);
    const data = alertSchema.parse({ ...JSON.parse(row.valor), activo });
    await tx.parametro.update({ where: { clave: id }, data: { valor: JSON.stringify(data), fechaActualizacion: new Date() } });
    return { clave: id, ...data };
  });
}

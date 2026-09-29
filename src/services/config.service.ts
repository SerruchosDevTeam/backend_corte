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
const defaults = [
  { clave: `${prefix}STOCK_MINIMO`, nombre: 'Stock mínimo', tipo: 'STOCK_MINIMO', valor: null, orden: 'FEFO', activo: false },
  { clave: `${prefix}STOCK_MAXIMO`, nombre: 'Stock máximo', tipo: 'STOCK_MAXIMO', valor: null, orden: 'FEFO', activo: false },
  { clave: `${prefix}VENCIMIENTO`, nombre: 'Vencimiento', tipo: 'VENCIMIENTO', valor: null, orden: 'FEFO', activo: false },
  { clave: `${prefix}ORDEN`, nombre: 'FEFO / Orden', tipo: 'ORDEN', valor: null, orden: 'FEFO', activo: false },
];

export async function listAlertas() {
  const rows = await prisma.parametro.findMany({ where: { clave: { startsWith: prefix } }, orderBy: { clave: 'asc' } });
  const stored = rows.map(row => ({ ...alertSchema.parse(JSON.parse(row.valor)), clave: row.clave }));
  return [...defaults.filter(row => !stored.some(item => item.clave === row.clave)), ...stored];
}

export async function saveAlerta(input: AlertaInput, existingKey?: string) {
  const clave = existingKey === undefined ? `${prefix}${randomUUID()}` : existingKey;
  if (!clave.startsWith(prefix) || clave.length > 100) throw new ServiceError('Identificador de alerta inválido.', 400);
  const data = { tipoDato: 'json', valor: JSON.stringify(input), fechaActualizacion: new Date() };
  if (existingKey !== undefined && !defaults.some(row => row.clave === clave)) {
    await prisma.parametro.update({ where: { clave }, data });
  } else {
    await prisma.parametro.upsert({ where: { clave }, create: { clave, ...data }, update: data });
  }
  return { clave, ...input };
}

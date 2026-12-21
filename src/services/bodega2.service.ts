import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';

export const DEFAULT_MAX_CAJAS_BODEGA_2 = 72;

const normalizar = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export async function findEnvaseCajaLatas(
  db: Pick<PrismaClient, 'tipoEnvase'> = prisma,
): Promise<{ idEnvase: number; nombreEnvase: string; cantidadMaxima: number } | null> {
  const envases = await db.tipoEnvase.findMany({
    select: { idEnvase: true, nombreEnvase: true, cantidadMaxima: true, activo: true },
    orderBy: { idEnvase: 'asc' },
  });
  const latas = envases.filter(e => normalizar(e.nombreEnvase).includes('lata'));
  if (!latas.length) return null;
  const elegido =
    latas.find(e => e.activo && normalizar(e.nombreEnvase) === 'caja latas') ??
    latas.find(e => e.activo) ??
    latas[0];
  return {
    idEnvase: elegido.idEnvase,
    nombreEnvase: elegido.nombreEnvase,
    cantidadMaxima: elegido.cantidadMaxima > 0 ? elegido.cantidadMaxima : DEFAULT_MAX_CAJAS_BODEGA_2,
  };
}

export interface Bodega2StockRow {
  idStock: number;
  idLote: number;
  lote: string;
  cerveza: string;
  cantidadCajas: number;
  fechaEnvasado: string;
  vencimiento: string;
  fechaActualizacion: string;
}

export interface Bodega2StockResponse {
  configured: boolean;
  bodega: { idBodega: number; nombre: string } | null;
  maxCajasPorPallet: number;
  envaseLatas: { idEnvase: number; nombreEnvase: string } | null;
  rows: Bodega2StockRow[];
}

// HU-18 CA-01 / CA-02: Bodega 2 almacena solo cajas de latas por lote (sin pallets).
export async function getBodega2Stock(
  actorId: number,
  db: Pick<PrismaClient, 'usuario' | 'bodega' | 'tipoEnvase' | 'stockBodega2'> = prisma,
): Promise<Bodega2StockResponse> {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está disponible.', 403);

  const [bodega, envaseLatas] = await Promise.all([
    db.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_2' }, select: { idBodega: true, nombre: true } }),
    findEnvaseCajaLatas(db),
  ]);

  const maxCajasPorPallet = envaseLatas?.cantidadMaxima ?? DEFAULT_MAX_CAJAS_BODEGA_2;
  const envaseInfo = envaseLatas ? { idEnvase: envaseLatas.idEnvase, nombreEnvase: envaseLatas.nombreEnvase } : null;

  if (!bodega) {
    return { configured: false, bodega: null, maxCajasPorPallet, envaseLatas: envaseInfo, rows: [] };
  }

  const registros = await db.stockBodega2.findMany({
    where: { idBodega: bodega.idBodega, cantidadCajas: { gt: 0 } },
    include: { lote: { include: { tipoCerveza: true } } },
    orderBy: [{ lote: { fechaProducida: 'asc' } }, { idLote: 'asc' }],
  });

  const rows: Bodega2StockRow[] = registros.map(reg => {
    const vencimiento = new Date(reg.lote.fechaProducida);
    vencimiento.setUTCDate(vencimiento.getUTCDate() + reg.lote.tipoCerveza.vidaUtil);
    return {
      idStock: reg.idStock,
      idLote: reg.idLote,
      lote: reg.lote.codigoLote,
      cerveza: reg.lote.tipoCerveza.nombreCerveza,
      cantidadCajas: reg.cantidadCajas,
      fechaEnvasado: reg.lote.fechaProducida.toISOString(),
      vencimiento: vencimiento.toISOString(),
      fechaActualizacion: reg.fechaActualizacion.toISOString(),
    };
  });

  return {
    configured: true,
    bodega,
    maxCajasPorPallet,
    envaseLatas: envaseInfo,
    rows,
  };
}

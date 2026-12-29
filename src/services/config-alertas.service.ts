import { prisma } from '../lib/prisma';
import { alertSchema, type AlertaInput } from '../schemas/config.schema';

export const ALERTA_PARAM_PREFIX = 'CONFIG_ALERTA_';

export type SeveridadStock = 'critico' | 'preventivo' | 'activo';

export interface AlertaStockEvaluada {
  clave: string;
  nombre: string;
  tipo: 'STOCK_MINIMO' | 'STOCK_MAXIMO';
  umbral: number;
  stockActual: number;
  diferencia: number;
  severidad: SeveridadStock;
  idCerveza: number | null;
  nombreCerveza: string | null;
  idEnvase: number | null;
  nombreEnvase: string | null;
  desglose: {
    camara: number;
    patio: number;
    bodega2: number;
  };
}

export interface AlertasStockResponse {
  reglasActivas: number;
  /** Solo alertas disparadas (critico o preventivo), para avisos activos y Dashboard. */
  alertas: AlertaStockEvaluada[];
  /** Todas las reglas activas evaluadas con su nivel de riesgo (critico, preventivo, activo/óptimo). */
  evaluadas: AlertaStockEvaluada[];
}

export interface StockPalletSnapshot {
  cantidadProductos: number;
  estado: 'EN_CAMARA' | 'PATIO';
  idEnvase: number;
  idCerveza: number;
}

export interface StockBodega2Snapshot {
  cantidadCajas: number;
  idCerveza: number;
}

export interface ReglaAlertaStored extends AlertaInput {
  clave: string;
}

function esEnvaseLata(nombreEnvase: string): boolean {
  const normalized = nombreEnvase
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return normalized.includes('lata');
}

export function evaluarReglasStock(params: {
  reglas: ReglaAlertaStored[];
  pallets: StockPalletSnapshot[];
  bodega2: StockBodega2Snapshot[];
  cervezas: Map<number, string>;
  envases: Map<number, string>;
  idEnvaseLatas: number | null;
  maxCajasLatas?: number;
}): AlertasStockResponse {
  const stockRules = params.reglas.filter(
    r => r.activo && (r.tipo === 'STOCK_MINIMO' || r.tipo === 'STOCK_MAXIMO') && r.valor !== null,
  );

  if (stockRules.length === 0) {
    return { reglasActivas: 0, alertas: [], evaluadas: [] };
  }

  const maxCajasPorPallet = params.maxCajasLatas && params.maxCajasLatas > 0 ? params.maxCajasLatas : 72;
  const evaluadas: AlertaStockEvaluada[] = [];

  for (const regla of stockRules) {
    const umbral = regla.valor as number;
    const idCerveza = regla.idCerveza ?? null;
    const idEnvase = regla.idEnvase ?? null;

    let camara = 0;
    let patio = 0;
    let bodega2Cajas = 0;

    for (const pallet of params.pallets) {
      if (idCerveza !== null && pallet.idCerveza !== idCerveza) continue;
      if (idEnvase !== null && pallet.idEnvase !== idEnvase) continue;
      if (pallet.estado === 'EN_CAMARA') camara += 1;
      else if (pallet.estado === 'PATIO') patio += 1;
    }

    const aplicaBodega2 = idEnvase === null || (params.idEnvaseLatas !== null && idEnvase === params.idEnvaseLatas);
    if (aplicaBodega2) {
      for (const row of params.bodega2) {
        if (idCerveza !== null && row.idCerveza !== idCerveza) continue;
        bodega2Cajas += row.cantidadCajas;
      }
    }

    const bodega2 = Math.round((bodega2Cajas / maxCajasPorPallet) * 10) / 10;
    const stockActual = Math.round((camara + patio + bodega2) * 10) / 10;
    const disparada = regla.tipo === 'STOCK_MINIMO' ? stockActual < umbral : stockActual > umbral;
    const diferencia = disparada
      ? Math.round((regla.tipo === 'STOCK_MINIMO' ? umbral - stockActual : stockActual - umbral) * 10) / 10
      : 0;
    const severidad: SeveridadStock = !disparada
      ? 'activo'
      : regla.tipo === 'STOCK_MINIMO'
        ? (stockActual === 0 || stockActual <= Math.floor(umbral * 0.5) ? 'critico' : 'preventivo')
        : (umbral === 0 || stockActual >= Math.ceil(umbral * 1.5) ? 'critico' : 'preventivo');

    evaluadas.push({
      clave: regla.clave,
      nombre: regla.nombre,
      tipo: regla.tipo as 'STOCK_MINIMO' | 'STOCK_MAXIMO',
      umbral,
      stockActual,
      diferencia,
      severidad,
      idCerveza,
      nombreCerveza: idCerveza !== null ? (params.cervezas.get(idCerveza) ?? `Estilo #${idCerveza}`) : null,
      idEnvase,
      nombreEnvase: idEnvase !== null ? (params.envases.get(idEnvase) ?? `Envase #${idEnvase}`) : null,
      desglose: { camara, patio, bodega2 },
    });
  }

  const severidadRank: Record<SeveridadStock, number> = { critico: 0, preventivo: 1, activo: 2 };
  evaluadas.sort((a, b) => {
    if (a.severidad !== b.severidad) return severidadRank[a.severidad] - severidadRank[b.severidad];
    if (a.tipo !== b.tipo) return a.tipo === 'STOCK_MINIMO' ? -1 : 1;
    const ratioA = a.diferencia / Math.max(1, a.umbral);
    const ratioB = b.diferencia / Math.max(1, b.umbral);
    if (ratioA !== ratioB) return ratioB - ratioA;
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  const alertas = evaluadas.filter(a => a.severidad !== 'activo');

  return {
    reglasActivas: stockRules.length,
    alertas,
    evaluadas,
  };
}

export async function getAlertasStockActivas(): Promise<AlertasStockResponse> {
  const paramRows = await prisma.parametro.findMany({
    where: { clave: { startsWith: ALERTA_PARAM_PREFIX } },
    orderBy: { clave: 'asc' },
  });

  const reglas: ReglaAlertaStored[] = [];
  for (const row of paramRows) {
    try {
      const parsed = alertSchema.parse(JSON.parse(row.valor));
      reglas.push({ ...parsed, clave: row.clave });
    } catch {
      // Ignora parámetros malformados sin romper la vista de alertas.
    }
  }

  const hasActiveStockRule = reglas.some(
    r => r.activo && (r.tipo === 'STOCK_MINIMO' || r.tipo === 'STOCK_MAXIMO') && r.valor !== null,
  );
  if (!hasActiveStockRule) {
    return { reglasActivas: 0, alertas: [], evaluadas: [] };
  }

  const [palletsRaw, bodega2Raw, cervezasRaw, envasesRaw] = await Promise.all([
    prisma.pallet.findMany({
      where: { estado: { in: ['EN_CAMARA', 'PATIO'] } },
      select: {
        cantidadProductos: true,
        estado: true,
        idEnvase: true,
        lote: { select: { idCerveza: true } },
      },
    }),
    prisma.stockBodega2.findMany({
      where: { cantidadCajas: { gt: 0 } },
      select: {
        cantidadCajas: true,
        lote: { select: { idCerveza: true } },
      },
    }),
    prisma.tipoCerveza.findMany({ select: { idCerveza: true, nombreCerveza: true } }),
    prisma.tipoEnvase.findMany({ select: { idEnvase: true, nombreEnvase: true, cantidadMaxima: true } }),
  ]);

  const cervezas = new Map(cervezasRaw.map(c => [c.idCerveza, c.nombreCerveza]));
  const envases = new Map(envasesRaw.map(e => [e.idEnvase, e.nombreEnvase]));
  const envaseLatas = envasesRaw.find(e => esEnvaseLata(e.nombreEnvase)) ?? null;

  return evaluarReglasStock({
    reglas,
    pallets: palletsRaw.map(p => ({
      cantidadProductos: p.cantidadProductos,
      estado: p.estado as 'EN_CAMARA' | 'PATIO',
      idEnvase: p.idEnvase,
      idCerveza: p.lote.idCerveza,
    })),
    bodega2: bodega2Raw.map(b => ({
      cantidadCajas: b.cantidadCajas,
      idCerveza: b.lote.idCerveza,
    })),
    cervezas,
    envases,
    idEnvaseLatas: envaseLatas?.idEnvase ?? null,
    maxCajasLatas: envaseLatas?.cantidadMaxima ?? 72,
  });
}

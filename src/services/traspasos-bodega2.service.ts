import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { DESTINO_ARMADO_BODEGA_2, DESTINO_DESARMADO_BODEGA_2 } from '../lib/movimientos';
import { planificarPalletsDesdeBodega2 } from '../lib/traspasos-armado';
import { desdeBodega2Schema, haciaBodega2Schema } from '../schemas/traspasos.schema';
import { findEnvaseCajaLatas } from './bodega2.service';
import { validarDestino } from './pallet-operations.service';
import {
  cargarMapaCamara,
  cargarPalletTraspaso,
  celdaKey,
  compactarCeldasCamara,
  exigirPalletDisponible,
  exigirPermisoTraspasos,
  FILAS,
  obtenerPosicionPatio,
  parseOrThrow,
  posKey,
  type CeldaCoord,
  type PalletTraspaso,
  type PosicionActualTraspaso,
} from './traspasos-helpers';

type HaciaBodega2Input = ReturnType<typeof haciaBodega2Schema.parse>;
type DesdeBodega2Input = ReturnType<typeof desdeBodega2Schema.parse>;
type ResumenLote = { idLote: number; lote: string; cerveza: string; cajasSumadas: number; stockNuevo: number };
type StockRegistro = {
  idStock: number;
  cantidadCajas: number;
  lote: { idLote: number; codigoLote: string; fechaProducida: Date; tipoCerveza: { nombreCerveza: string; vidaUtil: number } };
};
type DestinoPlanificado = { idPosicion: number; etiqueta: string };

interface HaciaBodega2State {
  actorId: number;
  input: HaciaBodega2Input;
  bodega2: { idBodega: number };
  estadoEsperado: 'PATIO' | 'EN_CAMARA';
  now: Date;
  celdasAfectadas: CeldaCoord[];
  idCamara: number | null;
  totalCajasSumadas: number;
  resumenMap: Map<number, ResumenLote>;
}

interface DesarmadoContext {
  state: HaciaBodega2State;
  pallet: PalletTraspaso;
  current: PosicionActualTraspaso;
  stockAnterior: number;
  stockNuevo: number;
}

interface CrearPalletB2Context {
  actorId: number;
  estadoNuevo: 'PATIO' | 'EN_CAMARA';
  envaseLatas: { idEnvase: number; nombreEnvase: string; cantidadMaxima: number };
  paso: { idLote: number; cantidadCajas: number };
  reg: StockRegistro;
  destino: DestinoPlanificado;
  cambio: { anterior: number; nuevo: number };
  now: Date;
}

function validarPalletParaBodega2(
  rawPallet: PalletTraspaso | null,
  req: { idPallet: number; input: HaciaBodega2Input; estadoEsperado: 'PATIO' | 'EN_CAMARA' },
) {
  const { idPallet, input, estadoEsperado } = req;
  const ubicacionLabel = input.origen === 'PATIO' ? 'Patio' : 'Cámara de frío';
  const { pallet, current } = exigirPalletDisponible(rawPallet, {
    idPallet, estado: estadoEsperado, tipoBodega: input.origen, ubicacionLabel,
  });
  // HU-18 CA-01: Bodega 2 almacena solo cajas de latas.
  if (mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase) !== 'Lata') {
    throw new ServiceError(
      `Bodega 2 almacena solo cajas de latas. El pallet #${idPallet} es de ${pallet.tipoEnvase.nombreEnvase}.`,
      400,
    );
  }
  return { pallet, current };
}

async function sumarStockBodega2(tx: Prisma.TransactionClient, req: { idBodega: number; idLote: number; cajas: number; now: Date }) {
  const key = { idBodega: req.idBodega, idLote: req.idLote };
  const stockActual = await tx.stockBodega2.findUnique({ where: { idBodega_idLote: key } });
  const stockAnterior = stockActual?.cantidadCajas ?? 0;
  const stockNuevo = stockAnterior + req.cajas;
  await tx.stockBodega2.upsert({
    where: { idBodega_idLote: key },
    create: { ...key, cantidadCajas: req.cajas, fechaActualizacion: req.now },
    update: { cantidadCajas: stockNuevo, fechaActualizacion: req.now },
  });
  return { stockAnterior, stockNuevo };
}

async function registrarDesarmadoBodega2(tx: Prisma.TransactionClient, ctx: DesarmadoContext) {
  const { state, pallet, current, stockAnterior, stockNuevo } = ctx;
  const origin = current.posicion;
  const origenTexto = state.input.origen === 'PATIO' ? origin.bodega.nombre : `${origin.fila}${origin.columna} · Nivel ${origin.nivel}`;
  await tx.pallet.update({ where: { idPallet: pallet.idPallet }, data: { estado: 'DESARMADO', version: { increment: 1 } } });
  await tx.palletPosicion.delete({ where: { idPallet: pallet.idPallet } });
  await tx.movimiento.create({
    data: {
      idUsuario: state.actorId,
      idPallet: pallet.idPallet,
      idPosicionOrigen: current.idPosicion,
      idPosicionDestino: null,
      fechaMovimiento: state.now,
      cantidad: current.cantidad,
      destino: DESTINO_DESARMADO_BODEGA_2,
    },
  });
  await tx.auditoria.create({
    data: {
      idUsuario: state.actorId,
      idEntidad: pallet.idPallet,
      entidad: 'pallet',
      accion: 'DESARMAR_A_BODEGA_2',
      fechaHora: state.now,
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote,
        estilo: pallet.lote.tipoCerveza.nombreCerveza,
        envase: pallet.tipoEnvase.nombreEnvase,
        origen: origenTexto,
        cajasSumadas: current.cantidad,
        stockAnteriorBodega2: stockAnterior,
        stockNuevoBodega2: stockNuevo,
        estadoAnterior: state.estadoEsperado,
        estadoNuevo: 'DESARMADO',
      }),
    },
  });
}

async function procesarPalletHaciaBodega2(tx: Prisma.TransactionClient, state: HaciaBodega2State, req: { idPallet: number }) {
  const rawPallet = await cargarPalletTraspaso(tx, req);
  const { pallet, current } = validarPalletParaBodega2(rawPallet, {
    idPallet: req.idPallet, input: state.input, estadoEsperado: state.estadoEsperado,
  });
  if (state.input.origen === 'CAMARA_FRIO_1') {
    state.idCamara = current.posicion.idBodega;
    state.celdasAfectadas.push({ fila: current.posicion.fila, columna: current.posicion.columna });
  }
  const { stockAnterior, stockNuevo } = await sumarStockBodega2(tx, {
    idBodega: state.bodega2.idBodega, idLote: pallet.idLote, cajas: current.cantidad, now: state.now,
  });
  await registrarDesarmadoBodega2(tx, { state, pallet, current, stockAnterior, stockNuevo });
  state.totalCajasSumadas += current.cantidad;
  const prev = state.resumenMap.get(pallet.idLote);
  state.resumenMap.set(pallet.idLote, {
    idLote: pallet.idLote,
    lote: pallet.lote.codigoLote,
    cerveza: pallet.lote.tipoCerveza.nombreCerveza,
    cajasSumadas: (prev?.cajasSumadas ?? 0) + current.cantidad,
    stockNuevo,
  });
}

export async function traspasarHaciaBodega2(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(haciaBodega2Schema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(tx, { actorId });
    const bodega2 = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_2' } });
    if (!bodega2) throw new ServiceError('Bodega 2 no está configurada en la base de datos.', 409);
    const state: HaciaBodega2State = {
      actorId,
      input,
      bodega2,
      estadoEsperado: input.origen === 'PATIO' ? 'PATIO' : 'EN_CAMARA',
      now: new Date(),
      celdasAfectadas: [],
      idCamara: null,
      totalCajasSumadas: 0,
      resumenMap: new Map(),
    };
    for (const idPallet of input.palletIds) {
      await procesarPalletHaciaBodega2(tx, state, { idPallet });
    }
    if (state.idCamara !== null && state.celdasAfectadas.length) {
      await compactarCeldasCamara(tx, { actorId, idBodega: state.idCamara, celdas: state.celdasAfectadas, now: state.now });
    }
    return {
      desarmados: input.palletIds.length,
      totalCajasSumadas: state.totalCajasSumadas,
      resumenPorLote: Array.from(state.resumenMap.values()),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

async function cargarConfigDesdeBodega2(tx: Prisma.TransactionClient, input: DesdeBodega2Input) {
  const [bodega2, destinoBodega, envaseLatas] = await Promise.all([
    tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_2' } }),
    tx.bodega.findFirst({ where: { tipo: input.destino } }),
    findEnvaseCajaLatas(tx),
  ]);
  if (!bodega2) throw new ServiceError('Bodega 2 no está configurada en la base de datos.', 409);
  if (!destinoBodega) {
    const mensaje = input.destino === 'PATIO' ? 'El Patio no está configurado.' : 'La Cámara de frío no está configurada.';
    throw new ServiceError(mensaje, 409);
  }
  if (!envaseLatas) throw new ServiceError('No existe un tipo de envase de cajas de latas configurado.', 409);
  return { bodega2, destinoBodega, envaseLatas };
}

async function validarStockBodega2(
  tx: Prisma.TransactionClient,
  bodega2: { idBodega: number },
  items: DesdeBodega2Input['items'],
) {
  // Validar stock disponible por cada lote antes de escribir nada (CA-10).
  const stockPorLote = new Map<number, StockRegistro>();
  for (const item of items) {
    const registro = await tx.stockBodega2.findUnique({
      where: { idBodega_idLote: { idBodega: bodega2.idBodega, idLote: item.idLote } },
      include: { lote: { include: { tipoCerveza: true } } },
    });
    const disponible = registro?.cantidadCajas ?? 0;
    if (!registro || item.cantidadCajas > disponible) {
      const codigo = registro?.lote.codigoLote ?? `#${item.idLote}`;
      throw new ServiceError(
        `Stock insuficiente en Bodega 2 para el lote ${codigo}: solicitaste ${item.cantidadCajas} cajas y hay ${disponible} disponibles.`,
        409,
      );
    }
    stockPorLote.set(item.idLote, registro);
  }
  return stockPorLote;
}

async function planificarDestinosCamara(
  tx: Prisma.TransactionClient,
  destinoBodega: { idBodega: number },
  input: DesdeBodega2Input,
  plan: { idLote: number; cantidadCajas: number }[],
): Promise<DestinoPlanificado[]> {
  const posicionesSolicitadas = input.posiciones ?? [];
  if (posicionesSolicitadas.length !== plan.length) {
    throw new ServiceError(
      `Debes seleccionar una celda en Cámara para cada uno de los ${plan.length} pallet(s) que se generarán.`,
      400,
    );
  }
  const { positionByKey, levelsByCell, occupiedEntries } = await cargarMapaCamara(tx, destinoBodega);
  const usadas = new Set<string>();
  const resultado: DestinoPlanificado[] = [];
  for (const loc of posicionesSolicitadas) {
    const fila = FILAS[loc.row];
    const columna = String(loc.col + 1);
    const key = celdaKey({ fila, columna });
    if (usadas.has(key)) {
      throw new ServiceError(`La celda ${fila}${columna} está repetida. Cada pallet de latas requiere su propia celda.`, 400);
    }
    const stack = occupiedEntries
      .filter(e => e.posicion.fila === fila && e.posicion.columna === columna)
      .map(e => ({ lata: mapEnvaseToFrontend(e.pallet.tipoEnvase.nombreEnvase) === 'Lata', nivel: e.posicion.nivel }));
    validarDestino(true, { row: loc.row, col: loc.col, nivel: 1 }, stack, levelsByCell.get(key) ?? 0);
    const targetPos = positionByKey.get(posKey({ fila, columna, nivel: 1 }));
    if (!targetPos) throw new ServiceError(`La celda ${fila}${columna} no está configurada en Cámara.`, 400);
    usadas.add(key);
    resultado.push({ idPosicion: targetPos.idPosicion, etiqueta: `${fila}${columna} · Nivel 1` });
  }
  return resultado;
}

async function prepararDestinosDesdeBodega2(
  tx: Prisma.TransactionClient,
  destinoBodega: { idBodega: number; nombre: string },
  input: DesdeBodega2Input,
  plan: { idLote: number; cantidadCajas: number }[],
): Promise<DestinoPlanificado[]> {
  if (input.destino === 'PATIO') {
    const posPatio = await obtenerPosicionPatio(tx, destinoBodega);
    return plan.map(() => ({ idPosicion: posPatio.idPosicion, etiqueta: destinoBodega.nombre }));
  }
  return planificarDestinosCamara(tx, destinoBodega, input, plan);
}

async function descontarStockBodega2(
  tx: Prisma.TransactionClient,
  items: DesdeBodega2Input['items'],
  stockPorLote: Map<number, StockRegistro>,
  now: Date,
) {
  // Descontar stock de Bodega 2 por cada lote (CA-11).
  const cambiosStock = new Map<number, { anterior: number; nuevo: number }>();
  for (const item of items) {
    const reg = stockPorLote.get(item.idLote)!;
    const stockNuevo = reg.cantidadCajas - item.cantidadCajas;
    cambiosStock.set(item.idLote, { anterior: reg.cantidadCajas, nuevo: stockNuevo });
    if (stockNuevo === 0) {
      await tx.stockBodega2.delete({ where: { idStock: reg.idStock } });
    } else {
      await tx.stockBodega2.update({
        where: { idStock: reg.idStock },
        data: { cantidadCajas: stockNuevo, fechaActualizacion: now },
      });
    }
  }
  return cambiosStock;
}

async function crearPalletArmado(tx: Prisma.TransactionClient, ctx: CrearPalletB2Context) {
  const { actorId, estadoNuevo, envaseLatas, paso, reg, destino, cambio, now } = ctx;
  const vencimiento = new Date(reg.lote.fechaProducida);
  vencimiento.setUTCDate(vencimiento.getUTCDate() + reg.lote.tipoCerveza.vidaUtil);
  const creado = await tx.pallet.create({
    data: {
      idLote: paso.idLote,
      idEnvase: envaseLatas.idEnvase,
      cantidadProductos: paso.cantidadCajas,
      fechaCreacion: now,
      fechaIngreso: now,
      fechaVencimiento: vencimiento,
      estado: estadoNuevo,
    },
    select: { idPallet: true },
  });
  await tx.palletPosicion.create({
    data: { idPallet: creado.idPallet, idPosicion: destino.idPosicion, cantidad: paso.cantidadCajas, fechaIngreso: now },
  });
  await tx.movimiento.create({
    data: {
      idUsuario: actorId,
      idPallet: creado.idPallet,
      idPosicionOrigen: null,
      idPosicionDestino: destino.idPosicion,
      fechaMovimiento: now,
      cantidad: paso.cantidadCajas,
      destino: DESTINO_ARMADO_BODEGA_2,
    },
  });
  await tx.auditoria.create({
    data: {
      idUsuario: actorId,
      idEntidad: creado.idPallet,
      entidad: 'pallet',
      accion: 'ARMAR_DESDE_BODEGA_2',
      fechaHora: now,
      detalle: JSON.stringify({
        lote: reg.lote.codigoLote,
        estilo: reg.lote.tipoCerveza.nombreCerveza,
        envase: envaseLatas.nombreEnvase,
        cantidadCajas: paso.cantidadCajas,
        maxCajasPorPallet: envaseLatas.cantidadMaxima,
        destino: destino.etiqueta,
        estadoNuevo,
        stockAnteriorBodega2: cambio.anterior,
        stockNuevoBodega2: cambio.nuevo,
      }),
    },
  });
  return {
    idPallet: creado.idPallet,
    idLote: paso.idLote,
    lote: reg.lote.codigoLote,
    cerveza: reg.lote.tipoCerveza.nombreCerveza,
    cantidadCajas: paso.cantidadCajas,
    ubicacion: destino.etiqueta,
  };
}

export async function traspasarDesdeBodega2(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(desdeBodega2Schema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(tx, { actorId });
    const { bodega2, destinoBodega, envaseLatas } = await cargarConfigDesdeBodega2(tx, input);
    const stockPorLote = await validarStockBodega2(tx, bodega2, input.items);
    const plan = planificarPalletsDesdeBodega2(input.items, envaseLatas.cantidadMaxima);
    const destinos = await prepararDestinosDesdeBodega2(tx, destinoBodega, input, plan);
    const now = new Date();
    const cambiosStock = await descontarStockBodega2(tx, input.items, stockPorLote, now);
    const estadoNuevo = input.destino === 'PATIO' ? 'PATIO' : 'EN_CAMARA';
    const palletsCreados = [];
    for (let i = 0; i < plan.length; i++) {
      const paso = plan[i];
      const creado = await crearPalletArmado(tx, {
        actorId,
        estadoNuevo,
        envaseLatas,
        paso,
        reg: stockPorLote.get(paso.idLote)!,
        destino: destinos[i],
        cambio: cambiosStock.get(paso.idLote)!,
        now,
      });
      palletsCreados.push(creado);
    }
    return {
      destino: input.destino,
      maxCajasPorPallet: envaseLatas.cantidadMaxima,
      totalPallets: palletsCreados.length,
      totalCajas: input.items.reduce((acc, item) => acc + item.cantidadCajas, 0),
      palletsCreados,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

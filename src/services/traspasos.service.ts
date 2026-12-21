import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { DESTINO_TRASPASO_PATIO } from '../lib/movimientos';
import { camaraAPatioSchema, patioACamaraSchema } from '../schemas/traspasos.schema';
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
  validarApiladoConPetainer,
  type CeldaCoord,
  type PalletTraspaso,
  type PosicionActualTraspaso,
  type VirtualCamaraItem,
} from './traspasos-helpers';

export { traspasarDesdeBodega2, traspasarHaciaBodega2 } from './traspasos-bodega2.service';

type PatioACamaraItem = ReturnType<typeof patioACamaraSchema.parse>['items'][number];

interface PatioACamaraState {
  actorId: number;
  now: Date;
  positionByKey: Map<string, { idPosicion: number }>;
  levelsByCell: Map<string, number>;
  virtualItems: VirtualCamaraItem[];
}

interface DesplazarTorreContext {
  state: PatioACamaraState;
  stack: VirtualCamaraItem[];
  celda: CeldaCoord;
  nivelDestino: number;
}

interface UbicarPalletContext {
  state: PatioACamaraState;
  pallet: PalletTraspaso;
  current: PosicionActualTraspaso;
  celda: CeldaCoord;
  nivel: number;
  tipoEnvase: string;
}

interface MoverAPatioContext {
  actorId: number;
  pallet: PalletTraspaso;
  current: PosicionActualTraspaso;
  patio: { nombre: string };
  target: { idPosicion: number };
  now: Date;
}

function validarDisponibleEnPatio(pallet: PalletTraspaso | null, req: { idPallet: number }) {
  return exigirPalletDisponible(pallet, {
    idPallet: req.idPallet, estado: 'PATIO', tipoBodega: 'PATIO', ubicacionLabel: 'Patio',
  });
}

function validarDisponibleEnCamara(pallet: PalletTraspaso | null, req: { idPallet: number }) {
  return exigirPalletDisponible(pallet, {
    idPallet: req.idPallet, estado: 'EN_CAMARA', tipoBodega: 'CAMARA_FRIO_1', ubicacionLabel: 'la cámara',
  });
}

function crearItemVirtual(ctx: UbicarPalletContext, targetPos: { idPosicion: number }): VirtualCamaraItem {
  return {
    idPallet: ctx.pallet.idPallet,
    idPosicion: targetPos.idPosicion,
    cantidad: ctx.current.cantidad,
    fila: ctx.celda.fila,
    columna: ctx.celda.columna,
    nivel: ctx.nivel,
    lata: ctx.tipoEnvase === 'Lata',
    petainer: ctx.tipoEnvase === 'Petainer',
  };
}

async function desplazarNivelesSuperiores(tx: Prisma.TransactionClient, ctx: DesplazarTorreContext) {
  const { state, stack, celda, nivelDestino } = ctx;
  for (const existing of stack.slice().reverse()) {
    if (existing.nivel < nivelDestino) continue;
    const nuevoNivel = existing.nivel + 1;
    const nextPos = state.positionByKey.get(posKey({ ...celda, nivel: nuevoNivel }));
    if (!nextPos) throw new ServiceError(`No hay espacio para desplazar la torre en ${celda.fila}${celda.columna}.`, 409);
    await tx.palletPosicion.update({ where: { idPallet: existing.idPallet }, data: { idPosicion: nextPos.idPosicion } });
    await tx.movimiento.create({
      data: {
        idUsuario: state.actorId,
        idPallet: existing.idPallet,
        idPosicionOrigen: existing.idPosicion,
        idPosicionDestino: nextPos.idPosicion,
        fechaMovimiento: state.now,
        cantidad: existing.cantidad,
      },
    });
    existing.nivel = nuevoNivel;
    existing.idPosicion = nextPos.idPosicion;
  }
}

async function ubicarPalletEnCamara(tx: Prisma.TransactionClient, ctx: UbicarPalletContext) {
  const { state, pallet, current, celda, nivel, tipoEnvase } = ctx;
  const targetPos = state.positionByKey.get(posKey({ ...celda, nivel }));
  if (!targetPos) {
    throw new ServiceError(`La posición ${celda.fila}${celda.columna} · Nivel ${nivel} no existe en Cámara.`, 400);
  }
  const posicionDestino = `${celda.fila}${celda.columna} · Nivel ${nivel}`;
  await tx.pallet.update({ where: { idPallet: pallet.idPallet }, data: { estado: 'EN_CAMARA', version: { increment: 1 } } });
  await tx.palletPosicion.update({
    where: { idPallet: pallet.idPallet },
    data: { idPosicion: targetPos.idPosicion, fechaIngreso: state.now },
  });
  await tx.movimiento.create({
    data: {
      idUsuario: state.actorId,
      idPallet: pallet.idPallet,
      idPosicionOrigen: current.idPosicion,
      idPosicionDestino: targetPos.idPosicion,
      fechaMovimiento: state.now,
      cantidad: current.cantidad,
    },
  });
  await tx.auditoria.create({
    data: {
      idUsuario: state.actorId,
      idEntidad: pallet.idPallet,
      entidad: 'pallet',
      accion: 'TRASPASO_PATIO_CAMARA',
      fechaHora: state.now,
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote,
        estilo: pallet.lote.tipoCerveza.nombreCerveza,
        envase: pallet.tipoEnvase.nombreEnvase,
        cantidad: current.cantidad,
        ubicacionOrigen: current.posicion.bodega.nombre,
        posicionDestino,
        estadoAnterior: 'PATIO',
        estadoNuevo: 'EN_CAMARA',
      }),
    },
  });
  state.virtualItems.push(crearItemVirtual(ctx, targetPos));
  return { idPallet: pallet.idPallet, lote: pallet.lote.codigoLote, posicion: posicionDestino };
}

async function procesarItemPatioACamara(tx: Prisma.TransactionClient, state: PatioACamaraState, item: PatioACamaraItem) {
  const rawPallet = await cargarPalletTraspaso(tx, item);
  const { pallet, current } = validarDisponibleEnPatio(rawPallet, item);
  const celda: CeldaCoord = { fila: FILAS[item.posicion.row], columna: String(item.posicion.col + 1) };
  const nivelesConfigurados = state.levelsByCell.get(celdaKey(celda)) ?? 0;
  const tipoEnvase = mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase);
  const stack = state.virtualItems
    .filter(v => v.fila === celda.fila && v.columna === celda.columna)
    .sort((a, b) => a.nivel - b.nivel);
  validarApiladoConPetainer({ tipoEnvase, destino: item.posicion, stack, nivelesConfigurados });
  await desplazarNivelesSuperiores(tx, { state, stack, celda, nivelDestino: item.posicion.nivel });
  return ubicarPalletEnCamara(tx, { state, pallet, current, celda, nivel: item.posicion.nivel, tipoEnvase });
}

// ── 1. Traspaso Patio → Cámara ───────────────────────────────────────────────

export async function traspasarPatioACamara(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(patioACamaraSchema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(tx, { actorId });
    const camara = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } });
    if (!camara) throw new ServiceError('No se encontró la cámara de frío principal.', 404);
    const { positionByKey, levelsByCell, virtualItems } = await cargarMapaCamara(tx, camara);
    const state: PatioACamaraState = { actorId, now: new Date(), positionByKey, levelsByCell, virtualItems };
    const resultados = [];
    for (const item of input.items) {
      resultados.push(await procesarItemPatioACamara(tx, state, item));
    }
    return { traspasados: resultados.length, pallets: resultados };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

async function registrarTraspasoAPatio(tx: Prisma.TransactionClient, ctx: MoverAPatioContext) {
  const { actorId, pallet, current, patio, target, now } = ctx;
  const origin = current.posicion;
  await tx.pallet.update({ where: { idPallet: pallet.idPallet }, data: { estado: 'PATIO', version: { increment: 1 } } });
  await tx.palletPosicion.update({
    where: { idPallet: pallet.idPallet },
    data: { idPosicion: target.idPosicion, fechaIngreso: now },
  });
  await tx.movimiento.create({
    data: {
      idUsuario: actorId,
      idPallet: pallet.idPallet,
      idPosicionOrigen: current.idPosicion,
      idPosicionDestino: target.idPosicion,
      fechaMovimiento: now,
      cantidad: current.cantidad,
      destino: DESTINO_TRASPASO_PATIO,
    },
  });
  await tx.auditoria.create({
    data: {
      idUsuario: actorId,
      idEntidad: pallet.idPallet,
      entidad: 'pallet',
      accion: 'TRASPASO_CAMARA_PATIO',
      fechaHora: now,
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote,
        estilo: pallet.lote.tipoCerveza.nombreCerveza,
        envase: pallet.tipoEnvase.nombreEnvase,
        cantidad: current.cantidad,
        posicionOrigen: `${origin.fila}${origin.columna} · Nivel ${origin.nivel}`,
        estadoAnterior: 'EN_CAMARA',
        estadoNuevo: 'PATIO',
        ubicacionDestino: patio.nombre,
      }),
    },
  });
}

// ── 2. Traspaso Cámara → Patio (uno o varios pallets) ───────────────────────

export async function traspasarCamaraAPatio(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(camaraAPatioSchema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(tx, { actorId });
    const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
    if (!patio) throw new ServiceError('El Patio no está configurado.', 409);
    const target = await obtenerPosicionPatio(tx, patio);
    const now = new Date();
    const celdasAfectadas: CeldaCoord[] = [];
    let idCamara: number | null = null;
    for (const idPallet of input.palletIds) {
      const { pallet, current } = validarDisponibleEnCamara(await cargarPalletTraspaso(tx, { idPallet }), { idPallet });
      idCamara = current.posicion.idBodega;
      celdasAfectadas.push({ fila: current.posicion.fila, columna: current.posicion.columna });
      await registrarTraspasoAPatio(tx, { actorId, pallet, current, patio, target, now });
    }
    if (idCamara !== null && celdasAfectadas.length) {
      await compactarCeldasCamara(tx, { actorId, idBodega: idCamara, celdas: celdasAfectadas, now });
    }
    return { traspasados: input.palletIds.length, palletIds: input.palletIds };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

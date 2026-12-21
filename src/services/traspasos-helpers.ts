import { Prisma } from '@prisma/client';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { palletPermissions } from './pallet-permissions.service';
import { validarDestino, type Location } from './pallet-operations.service';

export const FILAS = ['A', 'B', 'C', 'D'] as const;

export const PALLET_TRASPASO_INCLUDE = {
  lote: { include: { tipoCerveza: true } },
  tipoEnvase: true,
  posicionActual: { include: { posicion: { include: { bodega: true } } } },
} satisfies Prisma.PalletInclude;

export type PalletTraspaso = Prisma.PalletGetPayload<{ include: typeof PALLET_TRASPASO_INCLUDE }>;
export type PosicionActualTraspaso = NonNullable<PalletTraspaso['posicionActual']>;

export interface CeldaCoord {
  fila: string;
  columna: string;
}

export interface VirtualCamaraItem {
  idPallet: number;
  idPosicion: number;
  cantidad: number;
  fila: string;
  columna: string;
  nivel: number;
  lata: boolean;
  petainer: boolean;
}

export interface CompactarCeldasContext {
  actorId: number;
  idBodega: number;
  celdas: CeldaCoord[];
  now: Date;
}

export interface ApiladoCheck {
  tipoEnvase: string;
  destino: Location;
  stack: { lata: boolean; petainer: boolean; nivel: number }[];
  nivelesConfigurados: number;
}

export type ParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: { message: string }[] } };

export const cellCode = (loc: { row: number; col: number }) => `${FILAS[loc.row]}${loc.col + 1}`;
export const posKey = (pos: { fila: string; columna: string; nivel: number }) => `${pos.fila}:${pos.columna}:${pos.nivel}`;
export const celdaKey = (celda: CeldaCoord) => `${celda.fila}:${celda.columna}`;

export function parseOrThrow<T>(result: ParseResult<T>): T {
  if (!result.success) {
    throw new ServiceError(result.error.issues[0]?.message ?? 'Datos de traspaso inválidos.', 400);
  }
  return result.data;
}

export async function exigirPermisoTraspasos(tx: Prisma.TransactionClient, req: { actorId: number }) {
  const permisos = await palletPermissions(req.actorId, tx);
  if (!permisos.editar) {
    throw new ServiceError('Tu cargo no tiene permiso para realizar traspasos.', 403);
  }
}

export interface DisponibilidadRegla {
  idPallet: number;
  estado: 'PATIO' | 'EN_CAMARA';
  tipoBodega: 'PATIO' | 'CAMARA_FRIO_1';
  ubicacionLabel: string;
}

export async function cargarPalletTraspaso(tx: Prisma.TransactionClient, req: { idPallet: number }) {
  return tx.pallet.findUnique({ where: { idPallet: req.idPallet }, include: PALLET_TRASPASO_INCLUDE });
}

function cumpleUbicacion(pallet: PalletTraspaso, regla: DisponibilidadRegla) {
  if (pallet.estado !== regla.estado) return false;
  return pallet.posicionActual?.posicion.bodega.tipo === regla.tipoBodega;
}

export function exigirPalletDisponible(pallet: PalletTraspaso | null, regla: DisponibilidadRegla) {
  if (!pallet || !cumpleUbicacion(pallet, regla)) {
    throw new ServiceError(
      `El pallet #${regla.idPallet} ya no está disponible en ${regla.ubicacionLabel}. Actualiza la pantalla.`,
      409,
    );
  }
  return { pallet, current: pallet.posicionActual! };
}

export async function obtenerPosicionPatio(tx: Prisma.TransactionClient, patio: { idBodega: number }) {
  return tx.posicion.upsert({
    where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
    create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 },
    update: {},
  });
}

export async function cargarMapaCamara(tx: Prisma.TransactionClient, bodega: { idBodega: number }) {
  const [positions, occupiedEntries] = await Promise.all([
    tx.posicion.findMany({ where: { idBodega: bodega.idBodega } }),
    tx.palletPosicion.findMany({
      where: { posicion: { idBodega: bodega.idBodega }, pallet: { estado: 'EN_CAMARA' } },
      include: { posicion: true, pallet: { include: { tipoEnvase: true } } },
    }),
  ]);
  const positionByKey = new Map(positions.map(p => [posKey(p), p]));
  const levelsByCell = new Map<string, number>();
  for (const p of positions) {
    const key = celdaKey(p);
    levelsByCell.set(key, (levelsByCell.get(key) ?? 0) + 1);
  }
  const virtualItems: VirtualCamaraItem[] = occupiedEntries.map(e => {
    const mapped = mapEnvaseToFrontend(e.pallet.tipoEnvase.nombreEnvase);
    return {
      idPallet: e.idPallet,
      idPosicion: e.idPosicion,
      cantidad: e.cantidad,
      fila: e.posicion.fila,
      columna: e.posicion.columna,
      nivel: e.posicion.nivel,
      lata: mapped === 'Lata',
      petainer: mapped === 'Petainer',
    };
  });
  return { positionByKey, levelsByCell, virtualItems, occupiedEntries };
}

export function validarApiladoConPetainer(check: ApiladoCheck) {
  const { tipoEnvase, destino, stack, nivelesConfigurados } = check;
  const lata = tipoEnvase === 'Lata';
  const petainer = tipoEnvase === 'Petainer';
  validarDestino(lata, destino, stack, nivelesConfigurados);
  // DPO-012 / HU-06 CA-05: el Petainer nunca lleva nada encima (siempre ocupa el tope).
  if (petainer && destino.nivel !== stack.length + 1) {
    throw new ServiceError(`El Petainer debe ubicarse en el nivel superior de ${cellCode(destino)}.`, 400);
  }
  const petainerExistente = stack.find(p => p.petainer);
  if (petainerExistente && destino.nivel > petainerExistente.nivel) {
    throw new ServiceError(`No se puede apilar sobre un Petainer en ${cellCode(destino)}.`, 409);
  }
}

async function compactarUnaCelda(tx: Prisma.TransactionClient, ctx: { actorId: number; idBodega: number; celda: CeldaCoord; now: Date }) {
  const { actorId, idBodega, celda, now } = ctx;
  const remaining = await tx.palletPosicion.findMany({
    where: { posicion: { idBodega, fila: celda.fila, columna: celda.columna }, pallet: { estado: 'EN_CAMARA' } },
    include: { posicion: true },
    orderBy: { posicion: { nivel: 'asc' } },
  });
  if (!remaining.length) return;
  const levels = await tx.posicion.findMany({
    where: { idBodega, fila: celda.fila, columna: celda.columna },
    orderBy: { nivel: 'asc' },
  });
  for (let i = 0; i < remaining.length; i++) {
    const item = remaining[i];
    const target = levels.find(p => p.nivel === i + 1);
    if (!target) throw new ServiceError(`La torre ${celda.fila}${celda.columna} no tiene todos los niveles configurados.`, 409);
    if (target.idPosicion === item.idPosicion) continue;
    await tx.palletPosicion.update({ where: { idPallet: item.idPallet }, data: { idPosicion: target.idPosicion } });
    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: item.idPallet,
        idPosicionOrigen: item.idPosicion,
        idPosicionDestino: target.idPosicion,
        fechaMovimiento: now,
        cantidad: item.cantidad,
      },
    });
  }
}

export async function compactarCeldasCamara(tx: Prisma.TransactionClient, ctx: CompactarCeldasContext) {
  const unicas = Array.from(new Map(ctx.celdas.map(c => [celdaKey(c), c])).values());
  for (const celda of unicas) {
    await compactarUnaCelda(tx, { actorId: ctx.actorId, idBodega: ctx.idBodega, celda, now: ctx.now });
  }
}

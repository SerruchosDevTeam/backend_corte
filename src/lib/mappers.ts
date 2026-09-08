// src/lib/mappers.ts
// Funciones para convertir entre los modelos de Prisma y los tipos del frontend.

import { Pallet as PrismaPallet, NotaCalidad, EstiloCerveza, EstadoPallet, TipoEnvase } from '@prisma/client';

// ── Tipos del frontend (espejo de src/lib/types.ts en el frontend) ────────────

export type FrontEstilo = 'Lager' | 'IPA' | 'Ámbar' | 'Stout';
export type FrontEstado = 'En Cámara' | 'En Camión' | 'Despachado' | 'Entregado' | 'Reservado';
export type FrontEnvase = 'Barril' | 'Lata';

export interface FrontPallet {
  id: string;
  lote: string;
  estilo: FrontEstilo;
  fechaEnvasado: string;
  posicion: { row: number; col: number; nivel?: number };
  estado: FrontEstado;
  cantidad: number;
  envase: FrontEnvase;
  notasCalidad?: string[];
}

// ── Mappers Prisma enum → Frontend string ────────────────────────────────────

export function toFrontEstilo(e: EstiloCerveza): FrontEstilo {
  return e === 'Ambar' ? 'Ámbar' : (e as FrontEstilo);
}

export function toFrontEstado(e: EstadoPallet): FrontEstado {
  const map: Record<EstadoPallet, FrontEstado> = {
    EnCamara:   'En Cámara',
    EnCamion:   'En Camión',
    Despachado: 'Despachado',
    Entregado:  'Entregado',
    Reservado:  'Reservado',
  };
  return map[e];
}

export function toFrontEnvase(e: TipoEnvase): FrontEnvase {
  return e as FrontEnvase;
}

export function palletToFront(
  p: PrismaPallet & { notasCalidad?: NotaCalidad[] }
): FrontPallet {
  return {
    id:            p.id,
    lote:          p.lote,
    estilo:        toFrontEstilo(p.estilo),
    fechaEnvasado: p.fechaEnvasado.toISOString(),
    posicion: {
      row:   p.posicionRow,
      col:   p.posicionCol,
      nivel: p.posicionNivel,
    },
    estado:       toFrontEstado(p.estado),
    cantidad:     p.cantidad,
    envase:       toFrontEnvase(p.envase),
    notasCalidad: p.notasCalidad?.map((n) => n.texto),
  };
}

// ── Mappers Frontend string → Prisma enum ────────────────────────────────────

export function fromFrontEstilo(e: string): EstiloCerveza {
  const map: Record<string, EstiloCerveza> = {
    Lager: 'Lager', IPA: 'IPA', 'Ámbar': 'Ambar', Ambar: 'Ambar', Stout: 'Stout',
  };
  return map[e] ?? 'Lager';
}

export function fromFrontEstado(e: string): EstadoPallet {
  const map: Record<string, EstadoPallet> = {
    'En Cámara': 'EnCamara', 'En Camión': 'EnCamion',
    Despachado:  'Despachado', Entregado: 'Entregado', Reservado: 'Reservado',
  };
  return map[e] ?? 'EnCamara';
}

export function fromFrontEnvase(e: string): TipoEnvase {
  return e as TipoEnvase;
}

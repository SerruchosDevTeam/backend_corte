// src/lib/mappers.ts
// Mapeo bidireccional entre los valores de Prisma y los que espera el frontend.
// El frontend usa strings con tildes/espacios; Prisma usa PascalCase sin tildes.

import { EstadoPallet } from '@prisma/client';

// ── Estado del Pallet ────────────────────────────────────────────────────────

const ESTADO_MAP: Record<EstadoPallet, string> = {
  PATIO: 'Patio',
  EN_CAMARA: 'En Cámara',
  EN_CAMION: 'En Camión',
  DESPACHADO: 'Despachado',
  ENTREGADO: 'Entregado',
  RESERVADO: 'Reservado',
  ELIMINADO: 'Eliminado',
  DESARMADO: 'Desarmado',
};

export const mapEstadoToFrontend = (estado: EstadoPallet): string =>
  ESTADO_MAP[estado] ?? estado;

// ── Tipo de Envase ───────────────────────────────────────────────────────────

const ENVASE_MAP: Record<string, string> = {
  'Barril Euro': 'Barril',
  'Barril Slim': 'Barril',
  'Barril 30L': 'Barril',
  'Barril 50L': 'Barril',
  'Caja Latas': 'Lata',
  'Petainer': 'Petainer',
};

export const mapEnvaseToFrontend = (nombreEnvase: string): string =>
  ENVASE_MAP[nombreEnvase] ?? nombreEnvase;

// ── Estilo de Cerveza ────────────────────────────────────────────────────────

const ESTILO_MAP: Record<string, string> = {
  Ambar: 'Ámbar',
  Lager: 'Lager',
  IPA: 'IPA',
  Stout: 'Stout',
  Kombucha: 'Kombucha',
};

export const mapEstiloToFrontend = (nombreCerveza: string): string =>
  ESTILO_MAP[nombreCerveza] ?? nombreCerveza;

// ── Posición: fila/columna → row/col ─────────────────────────────────────────

const FILA_TO_ROW: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
};

/**
 * Convierte la fila de Prisma (ej. "A") a row numérico (ej. 0).
 * Fallback: intenta parsear como "F1" → row 0.
 */
export const mapFilaToRow = (fila: string): number => {
  if (FILA_TO_ROW[fila] !== undefined) return FILA_TO_ROW[fila];
  // Compatibilidad con el formato antiguo "F1", "F2"...
  const match = fila.match(/^F(\d+)$/i);
  return match ? parseInt(match[1], 10) - 1 : 0;
};

/**
 * Convierte la columna de Prisma (ej. "1") a col numérico (ej. 0).
 * Fallback: intenta parsear como "C1" → col 0.
 */
export const mapColumnaToCol = (columna: string): number => {
  const num = parseInt(columna, 10);
  if (!isNaN(num)) return num - 1; // "1" → 0, "2" → 1, etc.
  // Compatibilidad con "C1", "C2"...
  const match = columna.match(/^C(\d+)$/i);
  return match ? parseInt(match[1], 10) - 1 : 0;
};

// ── Inversos (frontend → Prisma) ────────────────────────────────────────────

const ROW_TO_FILA = ['A', 'B', 'C', 'D'];

export const mapRowToFila = (row: number): string =>
  ROW_TO_FILA[row] ?? `F${row + 1}`;

export const mapColToColumna = (col: number): string =>
  (col + 1).toString();

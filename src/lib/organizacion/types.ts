// Tipos, constantes de layout y normalizadores compartidos del motor HU-05 / HU-15.
// Alineado con el formato oficial de lote AA-XXX (HU-09/08/07) y zona horaria America/Santiago.

export type EnvaseMotor = 'LATA' | 'EURO' | 'SLIM' | 'PETAINER';
export type TipoZona = 'LATAS' | 'BARRILES' | 'MIXTA' | 'EXTRA' | 'AUXILIAR' | 'BLOQUEADA' | 'NO_EXISTE';

export interface PalletMotor {
  id: number;
  lote: string;
  estilo: string;
  envase: EnvaseMotor;
  envaseNombre: string;
  cantidad: number;
  /** Fecha de envasado en formato YYYY-MM-DD. */
  envasado: string;
  /** Horas que el pallet lleva fuera de la cámara. */
  horasFuera: number;
  /** Límite de horas fuera según el tipo de cerveza en la BD (para latas es siempre 12 h). */
  horasMaxFuera?: number;
}

export interface CeldaInfo {
  codigo: string;
  row: number;
  col: number;
  tipo: TipoZona;
  maxNiveles: number;
}

export interface AlertaOrganizacion {
  tipo: 'desorden' | 'emergencia_latas' | 'latas_patio' | 'horas_fuera' | 'capacidad' | 'especial' | 'dato_mal_puesto';
  severidad: 'critica' | 'advertencia' | 'info';
  mensaje: string;
  palletId?: number;
  posicion?: string;
}

export interface PasoOrganizacion {
  numero: number;
  pallet: PalletMotor;
  origen: string;
  nivelOrigen: number | null;
  destino: string;
  nivelDestino: number | null;
  temporal: boolean;
  esEmergencia: boolean;
  nota?: string;
}

export interface EstadoSnapshot {
  torres: Record<string, PalletMotor[]>;
  patio: PalletMotor[];
}

export interface EstadoInterno {
  torres: Record<string, PalletMotor[]>;
  patio: PalletMotor[];
}

export interface EntradaCamaraItem {
  celda: string;
  nivel: number;
  pallet: PalletMotor;
}

export interface ResultadoPlanOrganizacion {
  ordenadaInicial: boolean;
  ordenadaFinal: boolean;
  traslados: number;
  ahorroVsPatio: number | null;
  basePatio: number | null;
  ahorroVsVaciar: number;
  baseVaciar: number;
  duracionMs: number;
  palletsSalen: number;
  capacidadTotal: number;
  modo: 'reglas' | 'sin_cambios';
  alertasOrdenInicial: string[];
  alertasOrdenFinal: string[];
  avisos: AlertaOrganizacion[];
  palletsAfuera: PalletMotor[];
  pasos: PasoOrganizacion[];
  estadoInicial: EstadoSnapshot;
  estadoFinal: EstadoSnapshot;
}

export class OrganizacionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrganizacionValidationError';
  }
}

export const FILAS = ['A', 'B', 'C', 'D'] as const;
export const N_COLS = 6;
export const FILA_PUERTA = 3;
export const COLS_PUERTA = [2, 3] as const;
export const INF = 1_000_000;
export const PATIO = 'PATIO';

const ESTILOS_PRINCIPALES = ['Lager', 'IPA', 'Ambar', 'Stout'] as const;
export const PRIORIDAD_QUEDARSE = ['Lager', 'IPA', 'Ambar', 'Stout'] as const;
const LIMITE_HORAS_LATA = 12;

export const ORDEN_LATAS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export const ORDEN_BARRILES = ['A6', 'A5', 'B6', 'B5', 'C6', 'C5'] as const;
export const ORDEN_CENTRO = ['A4', 'A3', 'B4', 'B3', 'C4', 'C3', 'D4', 'D3'] as const;
export const ORDEN_LLENADO = ['D2', ...ORDEN_LATAS, ...ORDEN_BARRILES, ...ORDEN_CENTRO] as const;
export const ORDEN_EMERGENCIA_LATAS = ['A4', 'B4', 'C4', 'D4', 'D3'] as const;

export const FILAS_LATAS = [
  ['A1', 'A2', 'A3'],
  ['B1', 'B2', 'B3'],
  ['C1', 'C2', 'C3'],
] as const;
export const CELDAS_LATA_SECUENCIA = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'A3', 'B3', 'C3'] as const;
export const CELDAS_LATA_SET = new Set<string>(CELDAS_LATA_SECUENCIA);
export const CELDAS_BARRILES_SET = new Set<string>(ORDEN_BARRILES);
export const CELDAS_CENTRO_SET = new Set<string>(ORDEN_CENTRO);
export const CELDAS_EMERGENCIA_SET = new Set<string>(ORDEN_EMERGENCIA_LATAS);

export const PARED_DE: Record<string, string> = {
  A2: 'A1', B2: 'B1', C2: 'C1',
  A5: 'A6', B5: 'B6', C5: 'C6',
};
export const INTERIOR_DE: Record<string, string> = {
  A1: 'A2', B1: 'B2', C1: 'C2',
  A6: 'A5', B6: 'B5', C6: 'C5',
};

export const RANGO_LLENADO: Record<string, number> = Object.fromEntries(
  ORDEN_LLENADO.map((codigo, index) => [codigo, index]),
);

export const TODAS_CELDAS: string[] = [];
for (let r = 0; r < 4; r++) {
  for (let c = 0; c < N_COLS; c++) {
    TODAS_CELDAS.push(`${FILAS[r]}${c + 1}`);
  }
}

/** Fecha actual en Chile (YYYY-MM-DD), consistente con patio-ingreso.schema.ts (HU-09). */
export function hoyChileIso(ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(ahora);
}

/** Año actual de 2 dígitos en Chile (p. ej. 26 para 2026), consistente con HU-09. */
export function anioLoteActual(ahora = new Date()): number {
  const year = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/Santiago' })
    .formatToParts(ahora)
    .find(part => part.type === 'year')!.value;
  return Number(year.slice(-2));
}

/** Valida el formato oficial de lote AA-XXX (año <= actual, cocción 001 a 999). */
export function esFormatoLoteValido(codigo: string, anioMax = anioLoteActual()): boolean {
  const match = /^([0-9]{2})-([0-9]{3})$/.exec(codigo.trim());
  if (!match) return false;
  const anio = Number(match[1]);
  const coccion = Number(match[2]);
  return anio <= anioMax && coccion >= 1 && coccion <= 999;
}

/** Compara códigos de lote numéricamente cuando cumplen AA-XXX (año y cocción), con respaldo lexicográfico. */
export function compararCodigoLote(a: string, b: string): number {
  const ma = /^(\d{2})-(\d{1,3})$/.exec(a.trim());
  const mb = /^(\d{2})-(\d{1,3})$/.exec(b.trim());
  if (ma && mb) {
    const diffAnio = Number(ma[1]) - Number(mb[1]);
    if (diffAnio !== 0) return diffAnio;
    const diffCoccion = Number(ma[2]) - Number(mb[2]);
    if (diffCoccion !== 0) return diffCoccion;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

function tipoYCapacidadBase(r: number, c: number): { tipo: TipoZona; maxNiveles: number } {
  if (r < 3 && c < 3) return { tipo: 'LATAS', maxNiveles: 1 };
  if (r < 3 && c >= 4) return { tipo: 'BARRILES', maxNiveles: 4 };
  if (c === 3) return { tipo: 'MIXTA', maxNiveles: r === 0 ? 4 : r === 1 ? 3 : 2 };
  if (r === 3 && c === 0) return { tipo: 'BLOQUEADA', maxNiveles: 0 };
  if (r === 3 && c === 1) return { tipo: 'AUXILIAR', maxNiveles: 1 };
  if (r === 3 && c === 2) return { tipo: 'EXTRA', maxNiveles: 2 };
  return { tipo: 'NO_EXISTE', maxNiveles: 0 };
}

export function crearLayoutDefecto(limitesDb?: Record<string, number>): Record<string, CeldaInfo> {
  const lay: Record<string, CeldaInfo> = {};
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < N_COLS; c++) {
      const codigo = `${FILAS[r]}${c + 1}`;
      const base = tipoYCapacidadBase(r, c);
      let maxNiveles = base.maxNiveles;
      if (limitesDb && limitesDb[codigo] !== undefined && base.tipo !== 'BLOQUEADA' && base.tipo !== 'NO_EXISTE') {
        const dbVal = limitesDb[codigo];
        if (dbVal > 0) maxNiveles = codigo === 'D4' ? Math.min(dbVal, 2) : dbVal;
      }
      lay[codigo] = { codigo, row: r, col: c, tipo: base.tipo, maxNiveles };
    }
  }
  return lay;
}

function sinTildes(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizarEstilo(texto: string): string {
  const limpio = sinTildes(texto.trim());
  if (!limpio) throw new OrganizacionValidationError('Falta el estilo de cerveza en un pallet.');
  for (const estilo of ESTILOS_PRINCIPALES) {
    if (limpio.toLowerCase() === estilo.toLowerCase()) return estilo;
  }
  return texto.trim();
}

export function esEspecial(estilo: string): boolean {
  const limpio = sinTildes(estilo.trim()).toLowerCase();
  return !ESTILOS_PRINCIPALES.some(e => e.toLowerCase() === limpio);
}

export function normalizarEnvase(nombre: string): EnvaseMotor {
  const n = sinTildes(nombre).toLowerCase().trim();
  if (n.includes('petainer')) return 'PETAINER';
  if (n.includes('lata')) return 'LATA';
  if (n.includes('slim')) return 'SLIM';
  if (n.includes('euro') || n.includes('barril')) return 'EURO';
  throw new OrganizacionValidationError(`Envase «${nombre}» no reconocido (Lata, Euro, Slim o Petainer).`);
}

export function skuDe(p: PalletMotor): string {
  return `${normalizarEstilo(p.estilo)}::${p.envase}`;
}

export function limiteHorasDe(p: PalletMotor): number {
  if (p.envase === 'LATA') return LIMITE_HORAS_LATA;
  if (typeof p.horasMaxFuera === 'number' && p.horasMaxFuera > 0) return p.horasMaxFuera;
  const est = normalizarEstilo(p.estilo);
  if (est === 'Lager' || est === 'IPA') return 24;
  if (est === 'Ambar' || est === 'Stout') return 72;
  return 12;
}

export function etiquetaPallet(p: PalletMotor): string {
  const dd = p.envasado.slice(8, 10);
  const mm = p.envasado.slice(5, 7);
  return `${p.estilo} ${p.envaseNombre} (lote ${p.lote}, envasado ${dd}/${mm})`;
}

export function compararPalletMasViejoPrimero(a: PalletMotor, b: PalletMotor): number {
  if (a.envasado !== b.envasado) return a.envasado < b.envasado ? -1 : 1;
  if (a.estilo !== b.estilo) return a.estilo < b.estilo ? -1 : 1;
  if (a.envase !== b.envase) return a.envase < b.envase ? -1 : 1;
  const diffLote = compararCodigoLote(a.lote, b.lote);
  if (diffLote !== 0) return diffLote;
  return a.id - b.id;
}

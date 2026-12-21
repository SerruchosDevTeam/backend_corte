// Motor de sugerencia y ordenamiento de la cámara (HU-05 / HU-15).
// Portado del prototipo validado en demos/hu05/sugerencia_fuerza_bruta.py
// con las decisiones del PO del 30/11/2026 y 07/12/2026.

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
  origen: string; // 'PATIO' o 'A1'..'D4'
  nivelOrigen: number | null; // 1-indexed o null si viene de PATIO
  destino: string; // 'PATIO' o 'A1'..'D4'
  nivelDestino: number | null; // 1-indexed o null si va a PATIO
  temporal: boolean;
  esEmergencia: boolean;
  nota?: string;
}

export interface EstadoSnapshot {
  torres: Record<string, PalletMotor[]>; // abajo -> arriba
  patio: PalletMotor[];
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
const FILA_PUERTA = 3;
const COLS_PUERTA = [2, 3] as const; // col 3 y col 4 (0-indexed)
const INF = 1_000_000;
export const PATIO = 'PATIO';

const ESTILOS_PRINCIPALES = ['Lager', 'IPA', 'Ambar', 'Stout'] as const;
// Si falta espacio, se quedan dentro en este orden (Lager es lo último en salir; Stout sale primero).
const PRIORIDAD_QUEDARSE = ['Lager', 'IPA', 'Ambar', 'Stout'] as const;
const LIMITE_HORAS_LATA = 12;

export const ORDEN_LATAS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export const ORDEN_BARRILES = ['A6', 'A5', 'B6', 'B5', 'C6', 'C5'] as const;
export const ORDEN_CENTRO = ['A4', 'A3', 'B4', 'B3', 'C4', 'C3', 'D4', 'D3'] as const;
export const ORDEN_LLENADO = ['D2', ...ORDEN_LATAS, ...ORDEN_BARRILES, ...ORDEN_CENTRO] as const;

// Desborde de latas en emergencia: de adentro hacia afuera igual que ORDEN_CENTRO (sin dejar huecos en Col. 4).
export const ORDEN_EMERGENCIA_LATAS = ['A4', 'B4', 'C4', 'D4', 'D3'] as const;

const FILAS_LATAS = [
  ['A1', 'A2', 'A3'],
  ['B1', 'B2', 'B3'],
  ['C1', 'C2', 'C3'],
] as const;
const CELDAS_LATA_SECUENCIA = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'A3', 'B3', 'C3'] as const;
const CELDAS_LATA_SET = new Set<string>(CELDAS_LATA_SECUENCIA);
const CELDAS_BARRILES_SET = new Set<string>(ORDEN_BARRILES);
const CELDAS_CENTRO_SET = new Set<string>(ORDEN_CENTRO);
const CELDAS_EMERGENCIA_SET = new Set<string>(ORDEN_EMERGENCIA_LATAS);

const PARED_DE: Record<string, string> = {
  A2: 'A1', B2: 'B1', C2: 'C1',
  A5: 'A6', B5: 'B6', C5: 'C6',
};
const INTERIOR_DE: Record<string, string> = {
  A1: 'A2', B1: 'B2', C1: 'C2',
  A6: 'A5', B6: 'B5', C6: 'C5',
};

const RANGO_LLENADO: Record<string, number> = Object.fromEntries(
  ORDEN_LLENADO.map((codigo, index) => [codigo, index]),
);

export function crearLayoutDefecto(limitesDb?: Record<string, number>): Record<string, CeldaInfo> {
  const lay: Record<string, CeldaInfo> = {};
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < N_COLS; c++) {
      const codigo = `${FILAS[r]}${c + 1}`;
      let tipo: TipoZona = 'NO_EXISTE';
      let maxNiveles = 0;
      if (r < 3 && c < 3) {
        tipo = 'LATAS';
        maxNiveles = 1;
      } else if (r < 3 && c >= 4) {
        tipo = 'BARRILES';
        maxNiveles = 4;
      } else if (c === 3) {
        tipo = 'MIXTA';
        // HU-05 CA-04: A4=4, B4=3, C4=2, D4=2 (total 47 lugares).
        maxNiveles = r === 0 ? 4 : r === 1 ? 3 : 2;
      } else if (r === 3 && c === 0) {
        tipo = 'BLOQUEADA';
        maxNiveles = 0;
      } else if (r === 3 && c === 1) {
        tipo = 'AUXILIAR';
        maxNiveles = 1;
      } else if (r === 3 && c === 2) {
        tipo = 'EXTRA';
        maxNiveles = 2;
      }
      // Si la BD aporta límites válidos para celdas activas, respetarlos acotando D4 a 2 (CA-04).
      if (limitesDb && limitesDb[codigo] !== undefined && tipo !== 'BLOQUEADA' && tipo !== 'NO_EXISTE') {
        const dbVal = limitesDb[codigo];
        if (dbVal > 0) {
          maxNiveles = codigo === 'D4' ? Math.min(dbVal, 2) : dbVal;
        }
      }
      lay[codigo] = { codigo, row: r, col: c, tipo, maxNiveles };
    }
  }
  return lay;
}

export const TODAS_CELDAS: string[] = [];
for (let r = 0; r < 4; r++) {
  for (let c = 0; c < N_COLS; c++) {
    TODAS_CELDAS.push(`${FILAS[r]}${c + 1}`);
  }
}

function sinTildes(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizarEstilo(texto: string): string {
  const limpio = sinTildes(texto.trim());
  if (!limpio) {
    throw new OrganizacionValidationError('Falta el estilo de cerveza en un pallet.');
  }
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

function skuDe(p: PalletMotor): string {
  return `${normalizarEstilo(p.estilo)}::${p.envase}`;
}

function limiteHorasDe(p: PalletMotor): number {
  if (p.envase === 'LATA') return LIMITE_HORAS_LATA;
  if (typeof p.horasMaxFuera === 'number' && p.horasMaxFuera > 0) return p.horasMaxFuera;
  const est = normalizarEstilo(p.estilo);
  if (est === 'Lager' || est === 'IPA') return 24;
  if (est === 'Ambar' || est === 'Stout') return 72;
  return 12;
}

function etiquetaPallet(p: PalletMotor): string {
  const dd = p.envasado.slice(8, 10);
  const mm = p.envasado.slice(5, 7);
  return `${p.estilo} ${p.envaseNombre} (lote ${p.lote}, envasado ${dd}/${mm})`;
}

// ─── Estado interno mutable/clonable ─────────────────────────────────────────

interface EstadoInterno {
  torres: Record<string, PalletMotor[]>;
  patio: PalletMotor[];
}

function clonarEstado(e: EstadoInterno): EstadoInterno {
  const torres: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) {
    torres[c] = e.torres[c] ? [...e.torres[c]] : [];
  }
  return { torres, patio: [...e.patio] };
}

function compararPalletMasViejoPrimero(a: PalletMotor, b: PalletMotor): number {
  if (a.envasado !== b.envasado) return a.envasado < b.envasado ? -1 : 1;
  if (a.estilo !== b.estilo) return a.estilo < b.estilo ? -1 : 1;
  if (a.envase !== b.envase) return a.envase < b.envase ? -1 : 1;
  if (a.lote !== b.lote) return a.lote < b.lote ? -1 : 1;
  return a.id - b.id;
}

function palletsEnCamara(estado: EstadoInterno): Array<{ p: PalletMotor; celda: string; nivel: number }> {
  const out: Array<{ p: PalletMotor; celda: string; nivel: number }> = [];
  for (const celda of TODAS_CELDAS) {
    const torre = estado.torres[celda];
    for (let nivel = 0; nivel < torre.length; nivel++) {
      out.push({ p: torre[nivel], celda, nivel });
    }
  }
  return out;
}

function quitarDeEstado(estado: EstadoInterno, origen: string, palletId: number): { nuevo: EstadoInterno; pallet: PalletMotor } {
  const nuevo = clonarEstado(estado);
  if (origen === PATIO) {
    const idx = nuevo.patio.findIndex(p => p.id === palletId);
    if (idx === -1) throw new Error(`Pallet #${palletId} no está en el patio.`);
    const [pallet] = nuevo.patio.splice(idx, 1);
    return { nuevo, pallet };
  }
  const torre = nuevo.torres[origen];
  if (!torre.length || torre[torre.length - 1].id !== palletId) {
    throw new Error(`Pallet #${palletId} no está en el tope de ${origen}.`);
  }
  const pallet = torre.pop()!;
  return { nuevo, pallet };
}

function ponerEnEstado(estado: EstadoInterno, destino: string, pallet: PalletMotor): EstadoInterno {
  const nuevo = clonarEstado(estado);
  if (destino === PATIO) {
    nuevo.patio.push(pallet);
    nuevo.patio.sort(compararPalletMasViejoPrimero);
    return nuevo;
  }
  nuevo.torres[destino].push(pallet);
  return nuevo;
}

// ─── Acceso y Dijkstra por pasillo central ───────────────────────────────────

function coordsDe(codigo: string): [number, number] {
  return [FILAS.indexOf(codigo[0] as typeof FILAS[number]), Number(codigo.slice(1)) - 1];
}

function codigoDe(r: number, c: number): string {
  return `${FILAS[r]}${c + 1}`;
}

function celdasAproximacion(celda: string): string[] {
  const [r, c] = coordsDe(celda);
  if (c === COLS_PUERTA[0] || c === COLS_PUERTA[1]) {
    return r === FILA_PUERTA ? [] : [codigoDe(r + 1, c)];
  }
  if (c < COLS_PUERTA[0]) {
    return [codigoDe(r, c + 1), codigoDe(r, c + 2)];
  }
  return [codigoDe(r, c - 1), codigoDe(r, c - 2)];
}

function caminoMinimo(estado: EstadoInterno, layout: Record<string, CeldaInfo>): Record<string, number> {
  const dist: Record<string, number> = {};
  const centroTransitables: string[] = [];
  for (const codigo of TODAS_CELDAS) {
    const info = layout[codigo];
    if ((info.col === COLS_PUERTA[0] || info.col === COLS_PUERTA[1]) && info.tipo !== 'BLOQUEADA' && info.tipo !== 'NO_EXISTE') {
      dist[codigo] = INF;
      centroTransitables.push(codigo);
    }
  }
  const queue: Array<[number, string]> = [];
  for (const col of COLS_PUERTA) {
    const c = codigoDe(FILA_PUERTA, col);
    if (c in dist) {
      dist[c] = estado.torres[c].length;
      queue.push([dist[c], c]);
    }
  }
  while (queue.length > 0) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, actual] = queue.shift()!;
    if (d > dist[actual]) continue;
    const [r, c] = coordsDe(actual);
    for (const [nr, nc] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
      if (nr < 0 || nr >= 4 || nc < 0 || nc >= N_COLS) continue;
      const v = codigoDe(nr, nc);
      if (!(v in dist)) continue;
      const nd = d + estado.torres[v].length;
      if (nd < dist[v]) {
        dist[v] = nd;
        queue.push([nd, v]);
      }
    }
  }
  return dist;
}

interface AnalisisEstado {
  acceso: Record<string, number>;
  pallets: Array<{ p: PalletMotor; celda: string; nivel: number; dig: number }>;
}

function analizar(estado: EstadoInterno, layout: Record<string, CeldaInfo>): AnalisisEstado {
  const dist = caminoMinimo(estado, layout);
  const acceso: Record<string, number> = {};
  for (const celda of TODAS_CELDAS) {
    const info = layout[celda];
    if (info.tipo === 'BLOQUEADA' || info.tipo === 'NO_EXISTE') continue;
    const aprox = celdasAproximacion(celda);
    if (aprox.length === 0) {
      acceso[celda] = 0;
    } else {
      const enCentro = aprox.filter(a => a in dist);
      if (enCentro.length === 0) {
        acceso[celda] = INF;
      } else {
        let mejor = INF;
        for (const a of enCentro) {
          let costo = dist[a];
          for (const b of aprox) {
            if (b !== a) costo += estado.torres[b].length;
          }
          if (costo < mejor) mejor = costo;
        }
        acceso[celda] = mejor;
      }
    }
  }
  // Contra la pared (A1, B1, C1, A6, B6, C6): suma el costo de sacar toda la torre interior.
  for (const [interior, pared] of Object.entries(PARED_DE)) {
    if (acceso[interior] !== undefined && acceso[interior] < INF) {
      acceso[pared] = acceso[interior] + estado.torres[interior].length;
    }
  }
  const pallets = palletsEnCamara(estado).map(({ p, celda, nivel }) => ({
    p,
    celda,
    nivel,
    dig: (acceso[celda] ?? INF) + (estado.torres[celda].length - 1 - nivel),
  }));
  return { acceso, pallets };
}

// ─── Reglas físicas y de orden ───────────────────────────────────────────────

function d2Lleno(estado: EstadoInterno, layout: Record<string, CeldaInfo>): boolean {
  return estado.torres['D2'].length >= layout['D2'].maxNiveles;
}

function puedeColocar(
  estado: EstadoInterno,
  celda: string,
  p: PalletMotor,
  layout: Record<string, CeldaInfo>,
  permitirEmergenciaLatas = false,
): boolean {
  const info = layout[celda];
  if (!info || info.tipo === 'BLOQUEADA' || info.tipo === 'NO_EXISTE') return false;
  const torre = estado.torres[celda];
  if (torre.length >= info.maxNiveles) return false;
  if (torre.length > 0 && (torre[torre.length - 1].envase === 'LATA' || torre[torre.length - 1].envase === 'PETAINER')) {
    return false;
  }
  if (info.tipo === 'AUXILIAR') {
    return esEspecial(p.estilo);
  }
  if (esEspecial(p.estilo)) {
    return info.tipo === 'LATAS' && torre.length === 0 && d2Lleno(estado, layout);
  }
  if (p.envase === 'LATA') {
    if (torre.length > 0) return false;
    if (info.tipo === 'LATAS') return true;
    // HU-05 CA-05: en emergencia las latas pueden usar D3 o columna 4 (nivel 1, ocupando la torre).
    return permitirEmergenciaLatas && CELDAS_EMERGENCIA_SET.has(celda);
  }
  // HU-05 CA-04/CA-05: D3 (EXTRA) es auxiliar y admite cualquier pallet (incl. Petainer al tope).
  return info.tipo === 'BARRILES' || info.tipo === 'MIXTA' || info.tipo === 'EXTRA';
}

function admiteZona(celda: string, p: PalletMotor, layout: Record<string, CeldaInfo>, permitirEmergenciaLatas = false): boolean {
  const tipo = layout[celda].tipo;
  if (tipo === 'AUXILIAR') return esEspecial(p.estilo);
  if (esEspecial(p.estilo)) return tipo === 'LATAS';
  if (p.envase === 'LATA') {
    return tipo === 'LATAS' || (permitirEmergenciaLatas && CELDAS_EMERGENCIA_SET.has(celda));
  }
  return tipo === 'BARRILES' || tipo === 'MIXTA' || tipo === 'EXTRA';
}

function seccionesDe(p: PalletMotor): string[] {
  if (esEspecial(p.estilo)) return ['D2', ...ORDEN_LATAS];
  if (p.envase === 'LATA') return [...ORDEN_LATAS];
  return [...ORDEN_BARRILES];
}

interface ConflictoFecha {
  viejo: { p: PalletMotor; celda: string; nivel: number; dig: number };
  nuevo: { p: PalletMotor; celda: string; nivel: number; dig: number };
}

function violacionesFecha(estado: EstadoInterno, layout: Record<string, CeldaInfo>): ConflictoFecha[] {
  const porSku = new Map<string, Array<{ p: PalletMotor; celda: string; nivel: number; dig: number }>>();
  for (const item of analizar(estado, layout).pallets) {
    if (esEspecial(item.p.estilo)) continue;
    const sku = skuDe(item.p);
    const arr = porSku.get(sku) ?? [];
    arr.push(item);
    porSku.set(sku, arr);
  }
  const out: ConflictoFecha[] = [];
  for (const lista of porSku.values()) {
    lista.sort((a, b) => compararPalletMasViejoPrimero(a.p, b.p));
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        if (lista[i].p.envasado < lista[j].p.envasado && lista[i].dig > lista[j].dig) {
          out.push({ viejo: lista[i], nuevo: lista[j] });
        }
      }
    }
  }
  return out;
}

// ─── Agrupación de latas por fila (PO 30/11 + desborde CA-05 07/12) ──────────

function planLatas(pallets: PalletMotor[], actual?: EstadoInterno): Record<string, string> {
  const grupos = new Map<string, PalletMotor[]>();
  for (const p of pallets) {
    const s = skuDe(p);
    const arr = grupos.get(s) ?? [];
    arr.push(p);
    grupos.set(s, arr);
  }
  const orden = [...grupos.keys()].sort((a, b) => {
    const ga = grupos.get(a)!;
    const gb = grupos.get(b)!;
    if (gb.length !== ga.length) return gb.length - ga.length;
    const maxA = ga.reduce((m, x) => (x.envasado > m ? x.envasado : m), '');
    const maxB = gb.reduce((m, x) => (x.envasado > m ? x.envasado : m), '');
    if (maxA !== maxB) return maxB.localeCompare(maxA);
    return a.localeCompare(b);
  });

  const plan: Record<string, string> = {};
  const esSkuEspecial = (sku: string) => esEspecial(sku.split('::')[0] ?? '');

  if (orden.length > 3) {
    const normalesCeldas = [...CELDAS_LATA_SECUENCIA];
    const emergenciaCeldas = [...ORDEN_EMERGENCIA_LATAS];
    const totalTodos = orden.reduce((acc, s) => acc + grupos.get(s)!.length, 0);
    if (totalTodos <= normalesCeldas.length) {
      let idx = 0;
      for (const s of orden) {
        for (let k = 0; k < grupos.get(s)!.length; k++) {
          plan[normalesCeldas[idx++]] = s;
        }
      }
      return plan;
    }
    // Con desborde hacia emergencia: los especiales reservan lugares dentro de A1–C3 y solo latas normales pasan a D3/col. 4.
    const totalEsp = orden.filter(esSkuEspecial).reduce((acc, s) => acc + grupos.get(s)!.length, 0);
    const cupoNormalesEnZona = Math.max(0, normalesCeldas.length - totalEsp);
    const celdasParaNormales = [
      ...normalesCeldas.slice(0, cupoNormalesEnZona),
      ...emergenciaCeldas,
    ];
    const celdasParaEspeciales = normalesCeldas.slice(cupoNormalesEnZona);

    let idxNorm = 0;
    let idxEsp = 0;
    for (const s of orden) {
      const esp = esSkuEspecial(s);
      for (let k = 0; k < grupos.get(s)!.length; k++) {
        if (esp) {
          if (idxEsp < celdasParaEspeciales.length) {
            plan[celdasParaEspeciales[idxEsp++]] = s;
          }
        } else {
          if (idxNorm < celdasParaNormales.length) {
            plan[celdasParaNormales[idxNorm++]] = s;
          }
        }
      }
    }
    return plan;
  }

  const filasPorGrupo: Record<string, number> = Object.fromEntries(orden.map(s => [s, 1]));
  let libres = 3 - orden.length;
  for (const s of orden) {
    while (libres > 0 && grupos.get(s)!.length > 2 * filasPorGrupo[s]) {
      filasPorGrupo[s] += 1;
      libres -= 1;
    }
  }

  const filasDe: Record<string, number[]> = {};
  const tomadas = new Set<number>();
  if (actual) {
    for (const s of orden) {
      if (filasPorGrupo[s] !== 1) continue;
      const en = new Set<number>();
      const otros = new Set<number>();
      FILAS_LATAS.forEach((f, i) => {
        for (const c of [f[0], f[1]]) {
          for (const p of actual.torres[c]) {
            if (skuDe(p) === s) en.add(i);
            else otros.add(i);
          }
        }
      });
      if (en.size === 1) {
        const [filaIdx] = [...en];
        if (!otros.has(filaIdx) && !tomadas.has(filaIdx)) {
          filasDe[s] = [filaIdx];
          tomadas.add(filaIdx);
        }
      }
    }
  }

  const disponibles = [0, 1, 2].filter(i => !tomadas.has(i));
  for (const s of orden) {
    if (!filasDe[s]) {
      filasDe[s] = disponibles.splice(0, filasPorGrupo[s]);
    }
  }

  const sobran: string[] = [];
  for (const s of orden) {
    const propias = [...filasDe[s]].sort((a, b) => a - b).map(i => FILAS_LATAS[i]);
    const celdas = [
      ...propias.flatMap(f => [f[0], f[1]]),
      ...propias.map(f => f[2]),
    ];
    const n = grupos.get(s)!.length;
    for (const c of celdas.slice(0, n)) {
      plan[c] = s;
    }
    for (let k = celdas.length; k < n; k++) {
      sobran.push(s);
    }
  }

  // Sobrantes: primero resto de col. 3 y col. 1-2, luego emergencia D3 -> D4 -> C4 -> B4 -> A4 (CA-05).
  const libresC = [
    ...FILAS_LATAS.map(f => f[2]),
    ...FILAS_LATAS.flatMap(f => [f[0], f[1]]),
    ...ORDEN_EMERGENCIA_LATAS,
  ];
  for (const s of sobran) {
    const siguiente = libresC.find(c => !(c in plan));
    if (siguiente) plan[siguiente] = s;
  }
  return plan;
}

function latasEnZona(estado: EstadoInterno): PalletMotor[] {
  const out: PalletMotor[] = [];
  for (const c of CELDAS_LATA_SECUENCIA) {
    out.push(...estado.torres[c]);
  }
  for (const c of ORDEN_EMERGENCIA_LATAS) {
    for (const p of estado.torres[c]) {
      if (p.envase === 'LATA' && !esEspecial(p.estilo)) out.push(p);
    }
  }
  return out;
}

interface ProblemaLlenado {
  p: PalletMotor;
  celda: string;
  nivel: number;
  motivo: string;
}

function problemasLlenado(estado: EstadoInterno, layout: Record<string, CeldaInfo>): ProblemaLlenado[] {
  const out: ProblemaLlenado[] = [];
  const latasZonaLlena = CELDAS_LATA_SECUENCIA.every(c => estado.torres[c].length > 0);

  for (const { p, celda, nivel } of palletsEnCamara(estado)) {
    const debajo = clonarEstado(estado);
    debajo.torres[celda] = estado.torres[celda].slice(0, nivel);
    const permitirEmergencia = p.envase === 'LATA' && !esEspecial(p.estilo) && latasZonaLlena;
    if (!puedeColocar(debajo, celda, p, layout, permitirEmergencia)) {
      out.push({ p, celda, nivel, motivo: 'su posición no admite ese envase o lo que tiene debajo' });
    } else if (celda in PARED_DE && estado.torres[PARED_DE[celda]].length === 0) {
      out.push({ p, celda, nivel, motivo: `deja un hueco contra la pared en ${PARED_DE[celda]}` });
    } else if (CELDAS_LATA_SET.has(celda)) {
      continue;
    } else if (p.envase === 'LATA' && !esEspecial(p.estilo) && CELDAS_EMERGENCIA_SET.has(celda)) {
      if (!latasZonaLlena) {
        const libre = CELDAS_LATA_SECUENCIA.find(c => estado.torres[c].length === 0);
        out.push({ p, celda, nivel, motivo: `ocupa el centro con lugar en su zona (${libre})` });
      } else {
        // Sin huecos de adentro hacia afuera en Col. 4 / emergencia (A4 -> B4 -> C4 -> D4 -> D3).
        const idxEm = ORDEN_EMERGENCIA_LATAS.indexOf(celda as typeof ORDEN_EMERGENCIA_LATAS[number]);
        const huecoEm = ORDEN_EMERGENCIA_LATAS.slice(0, idxEm).find(c => estado.torres[c].length === 0);
        if (huecoEm) {
          out.push({ p, celda, nivel, motivo: `deja un hueco en el centro en ${huecoEm}` });
        }
      }
      continue;
    } else if (CELDAS_CENTRO_SET.has(celda)) {
      const sku = skuDe(p);
      const libre = seccionesDe(p).find(c => {
        if (!puedeColocar(estado, c, p, layout)) return false;
        const torre = estado.torres[c];
        return torre.length === 0 || skuDe(torre[torre.length - 1]) !== sku || torre[torre.length - 1].envasado >= p.envasado;
      });
      const [row, col] = coordsDe(celda);
      const hueco = [...ORDEN_CENTRO].find(c => {
        const [r2, c2] = coordsDe(c);
        return c2 === col && r2 < row && estado.torres[c].length === 0 && admiteZona(c, p, layout);
      });
      if (libre) {
        out.push({ p, celda, nivel, motivo: `ocupa el centro con lugar en su zona (${libre})` });
      } else if (hueco) {
        out.push({ p, celda, nivel, motivo: `deja un hueco en el centro en ${hueco}` });
      }
    }
  }

  const latasActuales = latasEnZona(estado);
  const plan = planLatas(latasActuales, estado);
  for (const celda of [...CELDAS_LATA_SECUENCIA, ...ORDEN_EMERGENCIA_LATAS]) {
    for (const p of estado.torres[celda]) {
      if (CELDAS_EMERGENCIA_SET.has(celda) && !(p.envase === 'LATA' && !esEspecial(p.estilo))) continue;
      if (plan[celda] !== skuDe(p)) {
        out.push({ p, celda, nivel: 0, motivo: 'las latas no están agrupadas por fila' });
      }
    }
  }
  return out;
}

function revisarOrden(estado: EstadoInterno, layout: Record<string, CeldaInfo>): string[] {
  const alertas: string[] = [];
  for (const { viejo, nuevo } of violacionesFecha(estado, layout)) {
    alertas.push(
      `${etiquetaPallet(viejo.p)} en ${viejo.celda} (excavación ${viejo.dig}) está más lejos que ${etiquetaPallet(nuevo.p)} en ${nuevo.celda} (excavación ${nuevo.dig}).`,
    );
  }
  for (const { p, celda, nivel, motivo } of problemasLlenado(estado, layout)) {
    alertas.push(`${etiquetaPallet(p)} en ${celda} nivel ${nivel + 1}: ${motivo}.`);
  }
  return alertas;
}

// ─── Decidir qué queda afuera y alertas (HU-05 CA-05, CA-06, CA-07, CA-15) ──

function compararSalidaBarril(a: PalletMotor, b: PalletMotor): number {
  const estA = normalizarEstilo(a.estilo);
  const estB = normalizarEstilo(b.estilo);
  const prioA = PRIORIDAD_QUEDARSE.indexOf(estA as typeof PRIORIDAD_QUEDARSE[number]);
  const prioB = PRIORIDAD_QUEDARSE.indexOf(estB as typeof PRIORIDAD_QUEDARSE[number]);
  // 1) Estilo: sale primero Stout (3), luego Ambar (2), IPA (1), Lager (0)
  if (prioA !== prioB) return prioB - prioA;
  // 2) Fecha: dentro del estilo, sale el más reciente primero
  if (a.envasado !== b.envasado) return b.envasado.localeCompare(a.envasado);
  // 3) Horas fuera: sale el que lleva menos horas fuera (el que lleva más tiempo entra primero)
  if (a.horasFuera !== b.horasFuera) return a.horasFuera - b.horasFuera;
  return b.id - a.id;
}

interface DecisionFuera {
  fueraIds: Set<number>;
  celdasEmergenciaLatas: string[];
  avisos: AlertaOrganizacion[];
}

function decidirFuera(estado: EstadoInterno, layout: Record<string, CeldaInfo>): DecisionFuera {
  const avisos: AlertaOrganizacion[] = [];
  const todos = [...palletsEnCamara(estado).map(x => x.p), ...estado.patio];
  const fueraIds = new Set<number>();

  // 1. Especiales: D2 y luego posiciones de latas A1–C3 (más nuevos afuera si sobran).
  const especiales = todos.filter(p => esEspecial(p.estilo)).sort(compararPalletMasViejoPrimero);
  const capAux = layout['D2'].maxNiveles;
  const nCeldasLatas = CELDAS_LATA_SECUENCIA.length;
  const enLatas = especiales.slice(capAux, capAux + nCeldasLatas);
  if (enLatas.length > 0) {
    avisos.push({
      tipo: 'especial',
      severidad: 'info',
      mensaje: `D2 está lleno: ${enLatas.length} ${enLatas.length === 1 ? 'pallet especial usa' : 'pallets especiales usan'} posiciones de latas.`,
    });
  }
  for (const p of especiales.slice(capAux + nCeldasLatas)) {
    fueraIds.add(p.id);
  }

  // 2. Latas (HU-05 CA-05): A1–C3 -> emergencia D3, D4, C4, B4, A4 -> patio solo como último recurso.
  const latas = todos.filter(p => !esEspecial(p.estilo) && p.envase === 'LATA');
  const libresLatasNormales = Math.max(0, nCeldasLatas - enLatas.length);
  const sobranLatasNormales = Math.max(0, latas.length - libresLatasNormales);
  const celdasEmergenciaLatas = ORDEN_EMERGENCIA_LATAS.slice(0, Math.min(sobranLatasNormales, ORDEN_EMERGENCIA_LATAS.length));
  if (celdasEmergenciaLatas.length > 0) {
    avisos.push({
      tipo: 'emergencia_latas',
      severidad: 'advertencia',
      mensaje: `Latas en modo emergencia: ${celdasEmergenciaLatas.length} ${celdasEmergenciaLatas.length === 1 ? 'pallet usa' : 'pallets usan'} ${celdasEmergenciaLatas.join(', ')} (nivel 1, ocupando toda la torre).`,
    });
  }
  const sobranLatasPatio = Math.max(0, sobranLatasNormales - celdasEmergenciaLatas.length);
  if (sobranLatasPatio > 0) {
    const latasOrdenSalida = [...latas].sort((a, b) => {
      if (a.envasado !== b.envasado) return b.envasado.localeCompare(a.envasado);
      if (a.horasFuera !== b.horasFuera) return a.horasFuera - b.horasFuera;
      return b.id - a.id;
    });
    for (const p of latasOrdenSalida.slice(0, sobranLatasPatio)) {
      fueraIds.add(p.id);
    }
    avisos.push({
      tipo: 'latas_patio',
      severidad: 'critica',
      mensaje: `No caben ${sobranLatasPatio} ${sobranLatasPatio === 1 ? 'pallet' : 'pallets'} de latas ni en emergencia (D3 y columna 4): quedan en el patio los más nuevos.`,
    });
  }

  // 3. Barriles y Petainers (descontando celdas usadas por latas en emergencia, CA-06).
  const usadasEmergenciaSet = new Set<string>(celdasEmergenciaLatas);
  const celdasParaBarriles = TODAS_CELDAS.filter(c => {
    const t = layout[c].tipo;
    return (t === 'BARRILES' || t === 'MIXTA' || t === 'EXTRA') && !usadasEmergenciaSet.has(c);
  });
  const capBarriles = celdasParaBarriles.reduce((acc, c) => acc + layout[c].maxNiveles, 0);

  let barriles = todos.filter(p => !esEspecial(p.estilo) && p.envase !== 'LATA');
  const petainers = barriles.filter(p => p.envase === 'PETAINER').sort(compararSalidaBarril);
  const lugaresPetainer = celdasParaBarriles.length;
  if (petainers.length > lugaresPetainer) {
    const excedente = petainers.length - lugaresPetainer;
    for (const p of petainers.slice(0, excedente)) {
      fueraIds.add(p.id);
    }
    avisos.push({
      tipo: 'capacidad',
      severidad: 'advertencia',
      mensaje: `Solo caben ${lugaresPetainer} Petainer (no admiten nada encima): ${excedente} quedan en el patio.`,
    });
    barriles = barriles.filter(p => !fueraIds.has(p.id));
  }

  const sobranBarriles = barriles.length - capBarriles;
  if (sobranBarriles > 0) {
    const ordenSalida = [...barriles].sort(compararSalidaBarril);
    for (const p of ordenSalida.slice(0, sobranBarriles)) {
      fueraIds.add(p.id);
    }
    avisos.push({
      tipo: 'capacidad',
      severidad: 'advertencia',
      mensaje: `Faltan ${sobranBarriles} lugares para barriles: quedan afuera según prioridad Stout → Ámbar → IPA → Lager.`,
    });
  }

  // 4. Alertas por horas fuera de cámara (HU-05 CA-15).
  for (const p of estado.patio) {
    const limite = limiteHorasDe(p);
    const quedaAfuera = fueraIds.has(p.id);
    if (p.horasFuera >= limite) {
      avisos.push({
        tipo: 'horas_fuera',
        severidad: 'critica',
        palletId: p.id,
        mensaje: `${etiquetaPallet(p)} lleva ${Math.round(p.horasFuera * 10) / 10} h fuera y superó el límite de ${limite} h.`,
      });
    } else if (quedaAfuera) {
      const restantes = Math.max(0, Math.round((limite - p.horasFuera) * 10) / 10);
      avisos.push({
        tipo: 'horas_fuera',
        severidad: restantes <= 6 ? 'critica' : 'advertencia',
        palletId: p.id,
        mensaje: `${etiquetaPallet(p)} queda en el patio: le quedan ${restantes} h (límite ${limite} h).`,
      });
    }
  }

  return { fueraIds, celdasEmergenciaLatas, avisos };
}

// ─── Bloqueadores y Pallets a sacar ──────────────────────────────────────────

function bloqueadoresDe(estado: EstadoInterno, celda: string, layout: Record<string, CeldaInfo>): Set<string> {
  if (celda in INTERIOR_DE) {
    const interior = INTERIOR_DE[celda];
    const out = bloqueadoresDe(estado, interior, layout);
    if (estado.torres[interior].length > 0) out.add(interior);
    return out;
  }
  const aprox = celdasAproximacion(celda);
  if (aprox.length === 0) return new Set();

  const dist: Record<string, number> = {};
  const previa: Record<string, string | null> = {};
  const queue: Array<[number, string]> = [];
  for (const col of COLS_PUERTA) {
    const c = codigoDe(FILA_PUERTA, col);
    dist[c] = estado.torres[c].length;
    previa[c] = null;
    queue.push([dist[c], c]);
  }
  while (queue.length > 0) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, actual] = queue.shift()!;
    if (d > dist[actual]) continue;
    const [r, c] = coordsDe(actual);
    for (const [nr, nc] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]]) {
      if (nr < 0 || nr >= 4 || nc < 0 || nc >= N_COLS) continue;
      if (nc !== COLS_PUERTA[0] && nc !== COLS_PUERTA[1]) continue;
      const v = codigoDe(nr, nc);
      const t = layout[v].tipo;
      if (t === 'BLOQUEADA' || t === 'NO_EXISTE') continue;
      const nd = d + estado.torres[v].length;
      if (nd < (dist[v] ?? INF)) {
        dist[v] = nd;
        previa[v] = actual;
        queue.push([nd, v]);
      }
    }
  }

  const entradas = aprox.filter(a => a in dist);
  if (entradas.length === 0) return new Set();
  const entrada = entradas.reduce((mejor, a) => {
    const costoA = dist[a] + aprox.filter(b => b !== a).reduce((s, b) => s + estado.torres[b].length, 0);
    const costoM = dist[mejor] + aprox.filter(b => b !== mejor).reduce((s, b) => s + estado.torres[b].length, 0);
    return costoA < costoM ? a : mejor;
  }, entradas[0]);

  const out = new Set<string>(aprox.filter(b => estado.torres[b].length > 0));
  let curr: string | null = entrada;
  while (curr !== null) {
    if (estado.torres[curr].length > 0) out.add(curr);
    curr = previa[curr] ?? null;
  }
  return out;
}

function palletsASacar(estado: EstadoInterno, fueraIds: Set<number>, layout: Record<string, CeldaInfo>): Record<string, number> {
  const marcados: Array<[string, number]> = [];
  for (const prob of problemasLlenado(estado, layout)) {
    marcados.push([prob.celda, prob.nivel]);
  }
  for (const { nuevo } of violacionesFecha(estado, layout)) {
    marcados.push([nuevo.celda, nuevo.nivel]);
  }
  for (const item of analizar(estado, layout).pallets) {
    if (fueraIds.has(item.p.id)) {
      marcados.push([item.celda, item.nivel]);
    }
  }
  const desde: Record<string, number> = {};
  for (const [c, n] of marcados) {
    desde[c] = desde[c] === undefined ? n : Math.min(n, desde[c]);
  }
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const c of Object.keys(desde)) {
      for (const b of bloqueadoresDe(estado, c, layout)) {
        if (desde[b] !== 0) {
          desde[b] = 0;
          cambio = true;
        }
      }
    }
  }
  const salen: Record<string, number> = {};
  for (const [c, n] of Object.entries(desde)) {
    const k = estado.torres[c].length - n;
    if (k > 0) salen[c] = k;
  }
  return salen;
}

function liberarCentro(estado: EstadoInterno, salen: Record<string, number>, fueraIds: Set<number>): Record<string, number> {
  const porGuardar = estado.patio.filter(p => !fueraIds.has(p.id));
  const haySalidas = Object.values(salen).some(k => k > 0);
  if (!haySalidas && porGuardar.length === 0) return { ...salen };
  const out = { ...salen };
  for (const c of ORDEN_CENTRO) {
    if (estado.torres[c].length > 0) {
      out[c] = estado.torres[c].length;
    }
  }
  return out;
}

function especialesALatas(base: EstadoInterno, aGuardar: PalletMotor[], layout: Record<string, CeldaInfo>): PalletMotor[] {
  const libresD2 = Math.max(0, layout['D2'].maxNiveles - base.torres['D2'].length);
  return aGuardar.filter(p => esEspecial(p.estilo)).sort(compararPalletMasViejoPrimero).slice(libresD2);
}

function rearmarLatas(
  inicial: EstadoInterno,
  fueraIds: Set<number>,
  salen: Record<string, number>,
  layout: Record<string, CeldaInfo>,
): Record<string, number> {
  let base = clonarEstado(inicial);
  let aGuardar: PalletMotor[] = [...inicial.patio];
  for (const [c, k] of Object.entries(salen)) {
    const torre = inicial.torres[c];
    for (let i = torre.length - 1; i >= torre.length - k; i--) {
      base = quitarDeEstado(base, c, torre[i].id).nuevo;
      aGuardar.push(torre[i]);
    }
  }
  aGuardar = aGuardar.filter(p => !fueraIds.has(p.id));
  const espLatas = especialesALatas(base, aGuardar, layout);
  const latasNuevas = [
    ...aGuardar.filter(p => p.envase === 'LATA' && !esEspecial(p.estilo)),
    ...espLatas,
  ];
  const plan = planLatas([...latasEnZona(base), ...latasNuevas], inicial);
  const malas: string[] = [];
  for (const c of [...CELDAS_LATA_SECUENCIA, ...ORDEN_EMERGENCIA_LATAS]) {
    for (const p of base.torres[c]) {
      if (CELDAS_EMERGENCIA_SET.has(c) && !(p.envase === 'LATA' && !esEspecial(p.estilo))) continue;
      if (plan[c] !== skuDe(p)) malas.push(c);
    }
  }
  if (malas.length === 0) return salen;
  const out = { ...salen };
  for (const c of malas) {
    out[c] = inicial.torres[c].length;
    for (const b of bloqueadoresDe(inicial, c, layout)) {
      out[b] = inicial.torres[b].length;
    }
  }
  return out;
}

// ─── Llenar zonas, latas y regla del pasillo ─────────────────────────────────

function ubicarLatas(
  base: EstadoInterno,
  aGuardar: PalletMotor[],
  layout: Record<string, CeldaInfo>,
): { estado: EstadoInterno; resto: PalletMotor[] } | null {
  const espLatas = especialesALatas(base, aGuardar, layout);
  const espIds = new Set(espLatas.map(p => p.id));
  const latas = [
    ...aGuardar.filter(p => p.envase === 'LATA' && !esEspecial(p.estilo)),
    ...espLatas,
  ];
  if (latas.length === 0) return { estado: base, resto: aGuardar };
  const latasIds = new Set(latas.map(p => p.id));

  const plan = planLatas([...latasEnZona(base), ...latas], base);
  const pendientes = new Map<string, PalletMotor[]>();
  for (const p of [...latas].sort(compararPalletMasViejoPrimero)) {
    const s = skuDe(p);
    const arr = pendientes.get(s) ?? [];
    arr.push(p);
    pendientes.set(s, arr);
  }

  let estado = clonarEstado(base);
  const secuencia = [...CELDAS_LATA_SECUENCIA, ...ORDEN_EMERGENCIA_LATAS];
  for (const celda of secuencia) {
    const sku = plan[celda];
    if (!sku || estado.torres[celda].length > 0) continue;
    const lista = pendientes.get(sku);
    if (!lista || lista.length === 0) continue;
    const p = lista.pop()!;
    const ok = puedeColocar(estado, celda, p, layout, true) || (espIds.has(p.id) && layout[celda].tipo === 'LATAS');
    if (!ok) return null;
    estado = ponerEnEstado(estado, celda, p);
  }
  for (const lista of pendientes.values()) {
    if (lista.length > 0) return null;
  }
  const resto = aGuardar.filter(p => !latasIds.has(p.id));
  return { estado, resto };
}

function excAjeno(estado: EstadoInterno, sku: string, layout: Record<string, CeldaInfo>): number {
  return analizar(estado, layout).pallets
    .filter(x => !esEspecial(x.p.estilo) && skuDe(x.p) !== sku)
    .reduce((acc, x) => acc + x.dig, 0);
}

function candidatosPosicion(estado: EstadoInterno, p: PalletMotor, layout: Record<string, CeldaInfo>): string[] {
  const seccion = seccionesDe(p).filter(c => puedeColocar(estado, c, p, layout));
  if (esEspecial(p.estilo) && seccion.includes('D2')) return ['D2'];
  const laterales = seccion.filter(c => estado.torres[c].length === 0 && (!(c in PARED_DE) || estado.torres[PARED_DE[c]].length > 0));
  if (laterales.length > 0) return laterales;
  const vaciasSeccion = seccion.filter(c => estado.torres[c].length === 0);
  if (vaciasSeccion.length > 0) return vaciasSeccion;
  // HU-05 CA-06: para barriles/Petainer, agotar todos los lugares apilables en A5–C6 antes de usar el pasillo central.
  if (!esEspecial(p.estilo) && p.envase !== 'LATA') {
    const sku = skuDe(p);
    const apilablesZona = seccion.filter(c => {
      const torre = estado.torres[c];
      return torre.length > 0 && (skuDe(torre[torre.length - 1]) !== sku || torre[torre.length - 1].envasado >= p.envasado);
    });
    if (apilablesZona.length > 0) return apilablesZona;
  }
  const centro = [...ORDEN_CENTRO].filter(c => estado.torres[c].length === 0 && puedeColocar(estado, c, p, layout));
  const propias = centro.filter(c => layout[c].tipo === 'LATAS');
  return (propias.length > 0 ? propias : centro).slice(0, 1);
}

function llenarZonas(base: EstadoInterno, aGuardar: PalletMotor[], layout: Record<string, CeldaInfo>): EstadoInterno | null {
  let estado = clonarEstado(base);
  const secciones = [
    aGuardar.filter(p => esEspecial(p.estilo)),
    aGuardar.filter(p => !esEspecial(p.estilo) && p.envase === 'LATA'),
    aGuardar.filter(p => !esEspecial(p.estilo) && p.envase !== 'LATA'),
  ];
  const enZona = ORDEN_BARRILES.reduce((acc, c) => acc + estado.torres[c].length, 0);
  const altura = Math.min(4, Math.max(1, Math.ceil((secciones[2].length + enZona) / ORDEN_BARRILES.length)));

  for (const pallets of secciones) {
    const grupos = new Map<string, PalletMotor[]>();
    for (const p of pallets) {
      const s = skuDe(p);
      const arr = grupos.get(s) ?? [];
      arr.push(p);
      grupos.set(s, arr);
    }
    const skusOrdenados = [...grupos.keys()].sort((a, b) => {
      const ga = grupos.get(a)!;
      const gb = grupos.get(b)!;
      if (gb.length !== ga.length) return gb.length - ga.length;
      const minA = ga.reduce((m, x) => (x.envasado < m ? x.envasado : m), '9999-99-99');
      const minB = gb.reduce((m, x) => (x.envasado < m ? x.envasado : m), '9999-99-99');
      if (minA !== minB) return minA.localeCompare(minB);
      return a.localeCompare(b);
    });

    for (const sku of skusOrdenados) {
      let torreActual: string | null = null;
      const restantes = [...grupos.get(sku)!].sort((a, b) => -compararPalletMasViejoPrimero(a, b));
      while (restantes.length > 0) {
        const p = restantes[0];
        const limite = torreActual ? layout[torreActual].maxNiveles : 0;
        const completa = torreActual !== null && (restantes.length + estado.torres[torreActual].length >= limite);
        const tope = completa ? limite : altura;
        let destino: string;
        if (torreActual && estado.torres[torreActual].length < tope && puedeColocar(estado, torreActual, p, layout)) {
          destino = torreActual;
        } else {
          let opciones = candidatosPosicion(estado, p, layout);
          if (opciones.length === 0) {
            opciones = TODAS_CELDAS.filter(c => {
              const torre = estado.torres[c];
              if (torre.length === 0 || !puedeColocar(estado, c, p, layout)) return false;
              const topeP = torre[torre.length - 1];
              return skuDe(topeP) !== sku || topeP.envasado >= p.envasado;
            });
          }
          if (opciones.length === 0) return null;
          const maxCap = Math.max(...opciones.map(c => layout[c].maxNiveles));
          const llena = restantes.length >= maxCap;
          const excAntes = excAjeno(estado, sku, layout);
          destino = opciones.reduce((mejor, c) => {
            const eM = ponerEnEstado(estado, mejor, p);
            const eC = ponerEnEstado(estado, c, p);
            const kM = [
              violacionesFecha(eM, layout).length,
              llena ? RANGO_LLENADO[mejor] : 0,
              excAjeno(eM, sku, layout) - excAntes,
              RANGO_LLENADO[mejor],
            ];
            const kC = [
              violacionesFecha(eC, layout).length,
              llena ? RANGO_LLENADO[c] : 0,
              excAjeno(eC, sku, layout) - excAntes,
              RANGO_LLENADO[c],
            ];
            for (let i = 0; i < kM.length; i++) {
              if (kC[i] !== kM[i]) return kC[i] < kM[i] ? c : mejor;
            }
            return mejor;
          }, opciones[0]);
        }
        estado = ponerEnEstado(estado, destino, p);
        torreActual = destino;
        restantes.shift();
      }
    }
  }
  return estado;
}

function repartirPorFecha(base: EstadoInterno, estado: EstadoInterno, layout: Record<string, CeldaInfo>): EstadoInterno {
  const exc = new Map<string, number>();
  for (const item of analizar(estado, layout).pallets) {
    exc.set(`${item.celda}:${item.nivel}`, item.dig);
  }
  const lugares = new Map<string, Array<{ celda: string; nivel: number }>>();
  for (const { p, celda, nivel } of palletsEnCamara(estado)) {
    if (nivel >= base.torres[celda].length) {
      const s = skuDe(p);
      const arr = lugares.get(s) ?? [];
      arr.push({ celda, nivel });
      lugares.set(s, arr);
    }
  }
  const resultado = clonarEstado(estado);
  resultado.patio = [];
  for (const slots of lugares.values()) {
    const pallets = slots.map(s => estado.torres[s.celda][s.nivel]).sort((a, b) => -compararPalletMasViejoPrimero(a, b));
    const slotsOrdenados = [...slots].sort((a, b) => {
      const ea = exc.get(`${a.celda}:${a.nivel}`) ?? 0;
      const eb = exc.get(`${b.celda}:${b.nivel}`) ?? 0;
      if (eb !== ea) return eb - ea;
      return a.nivel - b.nivel;
    });
    for (let i = 0; i < slotsOrdenados.length; i++) {
      const { celda, nivel } = slotsOrdenados[i];
      resultado.torres[celda][nivel] = pallets[i];
    }
  }
  return resultado;
}

function llenar(baseOriginal: EstadoInterno, aGuardarOriginal: PalletMotor[], layout: Record<string, CeldaInfo>): EstadoInterno | null {
  const resLatas = ubicarLatas(baseOriginal, aGuardarOriginal, layout);
  if (!resLatas) return null;
  const { estado: base, resto: aGuardar } = resLatas;
  const final = llenarZonas(base, aGuardar, layout);
  if (!final) return null;

  const nuevosPasillo = [...ORDEN_CENTRO].flatMap(c =>
    final.torres[c].slice(base.torres[c].length).filter(p => !esEspecial(p.estilo) && p.envase !== 'LATA'),
  );
  if (nuevosPasillo.length === 0) {
    return repartirPorFecha(baseOriginal, final, layout);
  }

  // Regla del pasillo (PO 30/11): los barriles más viejos de cada grupo van arriba en el pasillo.
  const grupos = new Map<string, PalletMotor[]>();
  for (const p of aGuardar) {
    if (!esEspecial(p.estilo) && p.envase !== 'LATA') {
      const s = skuDe(p);
      const arr = grupos.get(s) ?? [];
      arr.push(p);
      grupos.set(s, arr);
    }
  }
  const viejos = [...grupos.values()]
    .map(ps => [...ps].sort(compararPalletMasViejoPrimero)[0])
    .sort(compararPalletMasViejoPrimero)
    .slice(0, nuevosPasillo.length);
  const viejosIds = new Set(viejos.map(p => p.id));
  const resto = aGuardar.filter(p => !viejosIds.has(p.id));

  let estado = llenarZonas(base, resto, layout);
  if (estado) {
    const sobrantes: PalletMotor[] = [];
    for (const c of ORDEN_CENTRO) {
      const nuevos: PalletMotor[] = estado.torres[c].slice(base.torres[c].length);
      for (let i = nuevos.length - 1; i >= 0; i--) {
        const p: PalletMotor = nuevos[i];
        if (p.envase === 'LATA' && !esEspecial(p.estilo)) continue;
        sobrantes.push(p);
        estado = quitarDeEstado(estado, c, p.id).nuevo;
      }
    }
    const orden: Array<{ p: PalletMotor; alPasillo: boolean }> = [
      ...sobrantes.sort((a, b) => -compararPalletMasViejoPrimero(a, b)).map(p => ({ p, alPasillo: false })),
      ...viejos.sort((a, b) => -compararPalletMasViejoPrimero(a, b)).map(p => ({ p, alPasillo: true })),
    ];
    for (const { p, alPasillo } of orden) {
      const celdas = alPasillo ? [...ORDEN_CENTRO] : TODAS_CELDAS;
      const opciones = celdas.filter(c => puedeColocar(estado!, c, p, layout));
      if (opciones.length === 0) {
        estado = null;
        break;
      }
      const destino = opciones.reduce((mejor, c) => {
        const kM = [
          CELDAS_CENTRO_SET.has(mejor) && !alPasillo ? 1 : 0,
          problemasLlenado(ponerEnEstado(estado!, mejor, p), layout).length,
          CELDAS_CENTRO_SET.has(mejor) ? 1 : 0,
          RANGO_LLENADO[mejor],
        ];
        const kC = [
          CELDAS_CENTRO_SET.has(c) && !alPasillo ? 1 : 0,
          problemasLlenado(ponerEnEstado(estado!, c, p), layout).length,
          CELDAS_CENTRO_SET.has(c) ? 1 : 0,
          RANGO_LLENADO[c],
        ];
        for (let i = 0; i < kM.length; i++) {
          if (kC[i] !== kM[i]) return kC[i] < kM[i] ? c : mejor;
        }
        return mejor;
      }, opciones[0]);
      estado = ponerEnEstado(estado, destino, p);
    }
  }

  if (!estado) return repartirPorFecha(baseOriginal, final, layout);
  const repartido = repartirPorFecha(baseOriginal, estado, layout);
  if (violacionesFecha(repartido, layout).length > 0 || problemasLlenado(repartido, layout).length > 0) {
    return repartirPorFecha(baseOriginal, final, layout);
  }
  return repartido;
}

function pasilloFaltan(estado: EstadoInterno): string[] {
  const enPasilloIds = new Set<number>();
  let hayBarrilEnPasillo = false;
  for (const c of ORDEN_CENTRO) {
    for (const p of estado.torres[c]) {
      enPasilloIds.add(p.id);
      if (!esEspecial(p.estilo) && p.envase !== 'LATA') hayBarrilEnPasillo = true;
    }
  }
  if (!hayBarrilEnPasillo) return [];
  const grupos = new Map<string, PalletMotor[]>();
  for (const { p } of palletsEnCamara(estado)) {
    if (!esEspecial(p.estilo) && p.envase !== 'LATA') {
      const s = skuDe(p);
      const arr = grupos.get(s) ?? [];
      arr.push(p);
      grupos.set(s, arr);
    }
  }
  const faltan: string[] = [];
  for (const [sku, ps] of grupos.entries()) {
    const fechaMin = ps.reduce((m, x) => (x.envasado < m ? x.envasado : m), '9999-99-99');
    const tieneEnPasillo = ps.some(p => p.envasado === fechaMin && enPasilloIds.has(p.id));
    if (!tieneEnPasillo) faltan.push(sku);
  }
  return faltan;
}

// ─── Secuencia de traslados ──────────────────────────────────────────────────

interface RawMove {
  origen: string;
  destino: string;
  pallet: PalletMotor;
}

function simular(inicial: EstadoInterno, pasos: RawMove[], layout: Record<string, CeldaInfo>): EstadoInterno | null {
  let estado = clonarEstado(inicial);
  for (const { origen, destino, pallet } of pasos) {
    if (origen === destino) return null;
    if (origen !== PATIO) {
      const torre = estado.torres[origen];
      if (!torre.length || torre[torre.length - 1].id !== pallet.id || analizar(estado, layout).acceso[origen] !== 0) {
        return null;
      }
    } else if (!estado.patio.some(p => p.id === pallet.id)) {
      return null;
    }
    const intermedio = quitarDeEstado(estado, origen, pallet.id).nuevo;
    if (destino !== PATIO) {
      if (analizar(intermedio, layout).acceso[destino] !== 0 || !puedeColocar(intermedio, destino, pallet, layout, true)) {
        return null;
      }
    }
    estado = ponerEnEstado(intermedio, destino, pallet);
  }
  return estado;
}

function torresIguales(a: EstadoInterno, b: EstadoInterno): boolean {
  for (const c of TODAS_CELDAS) {
    if (a.torres[c].length !== b.torres[c].length) return false;
    for (let i = 0; i < a.torres[c].length; i++) {
      if (a.torres[c][i].id !== b.torres[c][i].id) return false;
    }
  }
  return true;
}

function generarSecuencia(
  inicial: EstadoInterno,
  salen: Record<string, number>,
  final: EstadoInterno,
  layout: Record<string, CeldaInfo>,
): RawMove[] | null {
  let estado = clonarEstado(inicial);
  let pasos: RawMove[] = [];
  const pendientes: Record<string, number> = { ...salen };

  while (Object.values(pendientes).some(k => k > 0)) {
    const an = analizar(estado, layout);
    const listas = Object.entries(pendientes)
      .filter(([c, k]) => k > 0 && an.acceso[c] === 0)
      .map(([c]) => c);
    if (listas.length === 0) return null;
    listas.sort((a, b) => {
      const ca = CELDAS_CENTRO_SET.has(a) ? 0 : 1;
      const cb = CELDAS_CENTRO_SET.has(b) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const [ra, colA] = coordsDe(a);
      const [rb, colB] = coordsDe(b);
      if (rb !== ra) return rb - ra; // desde la puerta (fila D) hacia el fondo
      return colA - colB;
    });
    const celda = listas[0];
    const p = estado.torres[celda][estado.torres[celda].length - 1];
    pasos.push({ origen: celda, destino: PATIO, pallet: p });
    estado = ponerEnEstado(quitarDeEstado(estado, celda, p.id).nuevo, PATIO, p);
    pendientes[celda] -= 1;
  }

  const faltan: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) {
    const info = layout[c];
    if (info.tipo === 'BLOQUEADA' || info.tipo === 'NO_EXISTE') continue;
    faltan[c] = final.torres[c].slice(estado.torres[c].length);
  }

  while (Object.values(faltan).some(ps => ps.length > 0)) {
    const an = analizar(estado, layout);
    const listas = Object.entries(faltan)
      .filter(([c, ps]) => ps.length > 0 && an.acceso[c] === 0 && puedeColocar(estado, c, ps[0], layout, true) && estado.patio.some(x => x.id === ps[0].id))
      .map(([c]) => c);
    if (listas.length === 0) return null;
    listas.sort((a, b) => {
      const ca = CELDAS_CENTRO_SET.has(a) ? 1 : 0;
      const cb = CELDAS_CENTRO_SET.has(b) ? 1 : 0;
      if (ca !== cb) return ca - cb; // zonas laterales primero, pasillo central al final
      return RANGO_LLENADO[a] - RANGO_LLENADO[b];
    });
    const celda = listas[0];
    const p = faltan[celda].shift()!;
    pasos.push({ origen: PATIO, destino: celda, pallet: p });
    estado = ponerEnEstado(quitarDeEstado(estado, PATIO, p.id).nuevo, celda, p);
  }

  // Optimización: un pallet lateral que sale al patio y vuelve a entrar a OTRA celda lateral puede ir directo si no estorba.
  let i = 0;
  while (i < pasos.length) {
    const { origen, destino, pallet } = pasos[i];
    if (destino === PATIO && !CELDAS_CENTRO_SET.has(origen)) {
      const j = pasos.findIndex((m, k) => k > i && m.origen === PATIO && m.pallet.id === pallet.id);
      if (j !== -1 && pasos[j].destino !== origen && !CELDAS_CENTRO_SET.has(pasos[j].destino)) {
        const prueba = [
          ...pasos.slice(0, i),
          { origen, destino: pasos[j].destino, pallet },
          ...pasos.slice(i + 1, j),
          ...pasos.slice(j + 1),
        ];
        const fin = simular(inicial, prueba, layout);
        if (fin && torresIguales(fin, final)) {
          pasos = prueba;
          continue;
        }
      }
    }
    i += 1;
  }

  return pasos;
}

// ─── Motor principal ─────────────────────────────────────────────────────────

function ejecutarPlanInterno(
  inicial: EstadoInterno,
  fueraIds: Set<number>,
  layout: Record<string, CeldaInfo>,
): { pasos: RawMove[]; final: EstadoInterno; palletsSalen: number } | null {
  let salen = palletsASacar(inicial, fueraIds, layout);
  salen = liberarCentro(inicial, rearmarLatas(inicial, fueraIds, salen, layout), fueraIds);
  let mejor: { final: EstadoInterno; salen: Record<string, number>; pasos: RawMove[] } | null = null;
  let final: EstadoInterno | null = null;
  let pasosValidos: RawMove[] | null = null;

  for (let iter = 0; iter < 60; iter++) {
    let base = clonarEstado(inicial);
    let aGuardar: PalletMotor[] = [...inicial.patio];
    for (const [c, k] of Object.entries(salen)) {
      const torre = inicial.torres[c];
      for (let i = torre.length - 1; i >= torre.length - k; i--) {
        base = quitarDeEstado(base, c, torre[i].id).nuevo;
        aGuardar.push(torre[i]);
      }
    }
    aGuardar = aGuardar.filter(p => !fueraIds.has(p.id)).sort(compararPalletMasViejoPrimero);
    base.patio = [];
    final = llenar(base, aGuardar, layout);
    const conflictos = final ? violacionesFecha(final, layout) : [];

    // Si alguna celda contra la pared recibió pallets nuevos pero su interior sigue ocupado, hay que sacar ese interior.
    if (final && conflictos.length === 0) {
      const bloqueadasPared: string[] = [];
      for (const [pared, interior] of Object.entries(INTERIOR_DE)) {
        if (final.torres[pared].length > base.torres[pared].length && base.torres[interior].length > 0) {
          bloqueadasPared.push(interior);
        }
      }
      if (bloqueadasPared.length > 0) {
        const nuevos = { ...salen };
        for (const interior of bloqueadasPared) {
          nuevos[interior] = inicial.torres[interior].length;
          for (const b of bloqueadoresDe(inicial, interior, layout)) {
            nuevos[b] = inicial.torres[b].length;
          }
        }
        salen = liberarCentro(inicial, nuevos, fueraIds);
        continue;
      }

      const enFinalIdsTmp = new Set(palletsEnCamara(final).map(x => x.p.id));
      const todosTmp = [...palletsEnCamara(inicial).map(x => x.p), ...inicial.patio];
      final.patio = todosTmp.filter(p => !enFinalIdsTmp.has(p.id)).sort(compararPalletMasViejoPrimero);
      const seq = generarSecuencia(inicial, salen, final, layout);
      if (seq) {
        mejor = { final, salen: { ...salen }, pasos: seq };
        pasosValidos = seq;
        const haySalidas = Object.values(salen).some(k => k > 0);
        if (!haySalidas && aGuardar.length === 0) break;

        const nuevos = { ...salen };
        for (const sku of pasilloFaltan(final)) {
          const quedan = palletsEnCamara(inicial).filter(
            x => skuDe(x.p) === sku && x.nivel < inicial.torres[x.celda].length - (nuevos[x.celda] ?? 0),
          );
          if (quedan.length === 0) continue;
          quedan.sort((a, b) => compararPalletMasViejoPrimero(a.p, b.p));
          const { celda, nivel } = quedan[0];
          nuevos[celda] = inicial.torres[celda].length - nivel;
          for (const b of bloqueadoresDe(inicial, celda, layout)) {
            nuevos[b] = inicial.torres[b].length;
          }
        }
        if (JSON.stringify(nuevos) === JSON.stringify(salen)) break;
        salen = liberarCentro(inicial, nuevos, fueraIds);
        continue;
      }
    }

    const nuevos = { ...salen };
    for (const { viejo, nuevo } of conflictos) {
      for (const item of [viejo, nuevo]) {
        if (item.nivel < inicial.torres[item.celda].length - (nuevos[item.celda] ?? 0)) {
          nuevos[item.celda] = inicial.torres[item.celda].length - item.nivel;
        }
      }
    }
    if (!final || JSON.stringify(nuevos) === JSON.stringify(salen)) {
      const reverso = [...ORDEN_LLENADO].reverse();
      const siguiente = reverso.find(c => inicial.torres[c].length > 0 && (nuevos[c] ?? 0) < inicial.torres[c].length);
      if (!siguiente) break;
      nuevos[siguiente] = inicial.torres[siguiente].length;
      for (const b of bloqueadoresDe(inicial, siguiente, layout)) {
        nuevos[b] = inicial.torres[b].length;
      }
    }
    salen = liberarCentro(inicial, nuevos, fueraIds);
  }

  if (
    mejor &&
    (!final || !pasosValidos ||
      violacionesFecha(final, layout).length > 0 ||
      pasilloFaltan(final).length > pasilloFaltan(mejor.final).length)
  ) {
    final = mejor.final;
    salen = mejor.salen;
    pasosValidos = mejor.pasos;
  }
  if (!final || !pasosValidos) return null;

  const palletsSalen = Object.values(salen).reduce((a, b) => a + b, 0);
  return { pasos: pasosValidos, final, palletsSalen };
}

function distanciaPuerta(celda: string): number {
  const [r, c] = coordsDe(celda);
  return (FILA_PUERTA - r) + Math.min(Math.abs(c - COLS_PUERTA[0]), Math.abs(c - COLS_PUERTA[1])) + 1;
}

function planOrdenPatio(
  inicial: EstadoInterno,
  fueraIds: Set<number>,
  layout: Record<string, CeldaInfo>,
): number | null {
  const transitables = TODAS_CELDAS
    .filter(c => layout[c].tipo !== 'BLOQUEADA' && layout[c].tipo !== 'NO_EXISTE')
    .sort((a, b) => distanciaPuerta(a) - distanciaPuerta(b) || a.localeCompare(b));
  let estado = clonarEstado(inicial);
  let ingresos = 0;
  for (const p of [...inicial.patio]) {
    if (fueraIds.has(p.id)) continue;
    const an = analizar(estado, layout);
    const destino = transitables.find(c => an.acceso[c] === 0 && puedeColocar(estado, c, p, layout, true));
    if (destino) {
      estado = ponerEnEstado(quitarDeEstado(estado, PATIO, p.id).nuevo, destino, p);
      ingresos += 1;
    }
  }
  const arreglo = ejecutarPlanInterno(estado, fueraIds, layout);
  if (!arreglo) return null;
  return ingresos + arreglo.pasos.length;
}

function snapshotDe(estado: EstadoInterno): EstadoSnapshot {
  const torres: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) {
    if (estado.torres[c].length > 0) torres[c] = [...estado.torres[c]];
  }
  return { torres, patio: [...estado.patio] };
}

// ─── Validación de entrada (HU-05 CA-12) ─────────────────────────────────────

export interface EntradaCamaraItem {
  celda: string;
  nivel: number; // 1-indexed
  pallet: PalletMotor;
}

export function validarYConstruirEstado(
  enCamara: EntradaCamaraItem[],
  enPatio: PalletMotor[],
  layout: Record<string, CeldaInfo>,
  hoyIso = new Date().toISOString().slice(0, 10),
): { estado: EstadoInterno; avisosDatos: AlertaOrganizacion[] } {
  const avisosDatos: AlertaOrganizacion[] = [];
  const validarPallet = (p: PalletMotor) => {
    normalizarEstilo(p.estilo);
    normalizarEnvase(p.envaseNombre || p.envase);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.envasado)) {
      throw new OrganizacionValidationError(`La fecha de envasado «${p.envasado}» del pallet #${p.id} no es válida.`);
    }
    if (p.envasado > hoyIso) {
      throw new OrganizacionValidationError(`La fecha de envasado ${p.envasado} del pallet #${p.id} es futura.`);
    }
    if (!Number.isFinite(p.horasFuera) || p.horasFuera < 0) {
      throw new OrganizacionValidationError(`Las horas fuera de cámara del pallet #${p.id} no pueden ser negativas ni inválidas.`);
    }
  };

  const porCelda = new Map<string, Array<{ nivel: number; pallet: PalletMotor }>>();
  for (const item of enCamara) {
    validarPallet(item.pallet);
    const codigo = item.celda.trim().toUpperCase();
    const info = layout[codigo];
    if (!info || info.tipo === 'BLOQUEADA' || info.tipo === 'NO_EXISTE') {
      throw new OrganizacionValidationError(`La posición ${codigo} no existe o está bloqueada.`);
    }
    const lista = porCelda.get(codigo) ?? [];
    lista.push({ nivel: item.nivel, pallet: item.pallet });
    porCelda.set(codigo, lista);
  }
  for (const p of enPatio) validarPallet(p);

  const torres: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) torres[c] = [];

  for (const [celda, lista] of porCelda.entries()) {
    lista.sort((a, b) => a.nivel - b.nivel);
    for (let i = 0; i < lista.length; i++) {
      if (lista[i].nivel !== i + 1) {
        throw new OrganizacionValidationError(`La posición ${celda} tiene niveles repetidos o saltados.`);
      }
    }
    if (lista.length > layout[celda].maxNiveles) {
      avisosDatos.push({
        tipo: 'dato_mal_puesto',
        severidad: 'advertencia',
        posicion: celda,
        mensaje: `${celda} tiene ${lista.length} pallets y admite ${layout[celda].maxNiveles}: se reubicará al organizar.`,
      });
    }
    torres[celda] = lista.map(x => x.pallet);
  }

  const estado: EstadoInterno = {
    torres,
    patio: [...enPatio].sort(compararPalletMasViejoPrimero),
  };

  // Lo mal puesto dentro de cámara se avisa, no se bloquea (CA-12).
  for (const c of TODAS_CELDAS) {
    const torre = estado.torres[c];
    if (torre.length === 0) continue;
    const parcial: EstadoInterno = {
      torres: Object.fromEntries(TODAS_CELDAS.map(k => [k, k === 'D2' && c !== 'D2' ? [...estado.torres['D2']] : []])),
      patio: [],
    };
    for (const p of torre) {
      if (!puedeColocar(parcial, c, p, layout, true)) {
        avisosDatos.push({
          tipo: 'dato_mal_puesto',
          severidad: 'advertencia',
          palletId: p.id,
          posicion: c,
          mensaje: `${c}: ${etiquetaPallet(p)} está en una posición que no cumple las reglas actuales.`,
        });
      }
      parcial.torres[c].push(p);
    }
  }

  return { estado, avisosDatos };
}

export function planificarOrganizacion(
  enCamara: EntradaCamaraItem[],
  enPatio: PalletMotor[],
  opciones?: { limitesDb?: Record<string, number>; hoyIso?: string },
): ResultadoPlanOrganizacion {
  const t0 = performance.now();
  const layout = crearLayoutDefecto(opciones?.limitesDb);
  const capacidadTotal = TODAS_CELDAS.reduce((acc, c) => acc + layout[c].maxNiveles, 0);
  const { estado: inicial, avisosDatos } = validarYConstruirEstado(enCamara, enPatio, layout, opciones?.hoyIso);

  const alertasOrdenInicial = revisarOrden(inicial, layout);
  const { fueraIds, celdasEmergenciaLatas, avisos: avisosFuera } = decidirFuera(inicial, layout);
  const emergenciaSet = new Set<string>(celdasEmergenciaLatas);

  const plan = ejecutarPlanInterno(inicial, fueraIds, layout);
  if (!plan) {
    throw new OrganizacionValidationError('No se pudo generar un plan válido para el estado actual de la cámara. Avisa al PO.');
  }

  // Enriquecer cada paso con niveles exactos, temporales y marcas de emergencia.
  let sim = clonarEstado(inicial);
  const pasos: PasoOrganizacion[] = plan.pasos.map((m, idx) => {
    if (m.origen === m.destino) {
      throw new OrganizacionValidationError(`Error interno de secuencia: paso ${idx + 1} intenta mover ${m.pallet.lote} al mismo origen (${m.origen}).`);
    }
    const nivelOrigen = m.origen === PATIO ? null : sim.torres[m.origen].length;
    const intermedio = quitarDeEstado(sim, m.origen, m.pallet.id).nuevo;
    const nivelDestino = m.destino === PATIO ? null : intermedio.torres[m.destino].length + 1;
    const temporal = plan.pasos.slice(idx + 1).some(sig => sig.origen === m.destino && sig.pallet.id === m.pallet.id);
    const esEmergencia = m.pallet.envase === 'LATA' && !esEspecial(m.pallet.estilo) && emergenciaSet.has(m.destino);
    const nota = esEmergencia
      ? `Lata en posición de emergencia (${m.destino} · nivel 1)`
      : temporal
        ? 'Temporal, se vuelve a mover'
        : m.destino === PATIO
          ? 'Sale al patio'
          : m.origen === PATIO
            ? 'Entra desde patio'
            : 'Reubicación directa';
    sim = ponerEnEstado(intermedio, m.destino, m.pallet);
    return {
      numero: idx + 1,
      pallet: m.pallet,
      origen: m.origen,
      nivelOrigen,
      destino: m.destino,
      nivelDestino,
      temporal,
      esEmergencia,
      nota,
    };
  });

  const alertasOrdenFinal = revisarOrden(plan.final, layout);
  const basePatio = planOrdenPatio(inicial, fueraIds, layout);
  const enCamaraCount = palletsEnCamara(inicial).length;
  const entranCount = inicial.patio.filter(p => !fueraIds.has(p.id)).length;
  const baseVaciar = 2 * enCamaraCount + entranCount;
  const duracionMs = Math.round((performance.now() - t0) * 100) / 100;

  return {
    ordenadaInicial: alertasOrdenInicial.length === 0,
    ordenadaFinal: alertasOrdenFinal.length === 0,
    traslados: pasos.length,
    ahorroVsPatio: basePatio === null ? null : basePatio - pasos.length,
    basePatio,
    ahorroVsVaciar: baseVaciar - pasos.length,
    baseVaciar,
    duracionMs,
    palletsSalen: plan.palletsSalen,
    capacidadTotal,
    modo: pasos.length === 0 ? 'sin_cambios' : 'reglas',
    alertasOrdenInicial,
    alertasOrdenFinal,
    avisos: [...avisosDatos, ...avisosFuera],
    palletsAfuera: [...plan.final.patio],
    pasos,
    estadoInicial: snapshotDe(inicial),
    estadoFinal: snapshotDe(plan.final),
  };
}

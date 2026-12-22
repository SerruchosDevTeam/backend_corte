// Operaciones puras de estado, coordenadas y acceso por pasillo central (Dijkstra).

import {
  COLS_PUERTA,
  FILA_PUERTA,
  FILAS,
  INF,
  N_COLS,
  PARED_DE,
  PATIO,
  TODAS_CELDAS,
  compararPalletMasViejoPrimero,
  type CeldaInfo,
  type EstadoInterno,
  type EstadoSnapshot,
  type PalletMotor,
} from './types';

export interface AnalisisEstado {
  acceso: Record<string, number>;
  pallets: Array<{ p: PalletMotor; celda: string; nivel: number; dig: number }>;
}

export function clonarEstado(e: EstadoInterno): EstadoInterno {
  const torres: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) {
    torres[c] = e.torres[c] ? [...e.torres[c]] : [];
  }
  return { torres, patio: [...e.patio] };
}

export function palletsEnCamara(estado: EstadoInterno): Array<{ p: PalletMotor; celda: string; nivel: number }> {
  const out: Array<{ p: PalletMotor; celda: string; nivel: number }> = [];
  for (const celda of TODAS_CELDAS) {
    const torre = estado.torres[celda];
    for (let nivel = 0; nivel < torre.length; nivel++) {
      out.push({ p: torre[nivel], celda, nivel });
    }
  }
  return out;
}

export function quitarDeEstado(
  estado: EstadoInterno,
  origen: string,
  palletId: number,
): { nuevo: EstadoInterno; pallet: PalletMotor } {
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

export function ponerEnEstado(estado: EstadoInterno, destino: string, pallet: PalletMotor): EstadoInterno {
  const nuevo = clonarEstado(estado);
  if (destino === PATIO) {
    nuevo.patio.push(pallet);
    nuevo.patio.sort(compararPalletMasViejoPrimero);
    return nuevo;
  }
  nuevo.torres[destino].push(pallet);
  return nuevo;
}

export function snapshotDe(estado: EstadoInterno): EstadoSnapshot {
  const torres: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) {
    if (estado.torres[c].length > 0) torres[c] = [...estado.torres[c]];
  }
  return { torres, patio: [...estado.patio] };
}

export function torresIguales(a: EstadoInterno, b: EstadoInterno): boolean {
  for (const c of TODAS_CELDAS) {
    if (a.torres[c].length !== b.torres[c].length) return false;
    for (let i = 0; i < a.torres[c].length; i++) {
      if (a.torres[c][i].id !== b.torres[c][i].id) return false;
    }
  }
  return true;
}

export function coordsDe(codigo: string): [number, number] {
  return [FILAS.indexOf(codigo[0] as typeof FILAS[number]), Number(codigo.slice(1)) - 1];
}

export function codigoDe(r: number, c: number): string {
  return `${FILAS[r]}${c + 1}`;
}

export function distanciaPuerta(celda: string): number {
  const [r, c] = coordsDe(celda);
  return (FILA_PUERTA - r) + Math.min(Math.abs(c - COLS_PUERTA[0]), Math.abs(c - COLS_PUERTA[1])) + 1;
}

export function celdasAproximacion(celda: string): string[] {
  const [r, c] = coordsDe(celda);
  if (c === COLS_PUERTA[0] || c === COLS_PUERTA[1]) {
    return r === FILA_PUERTA ? [] : [codigoDe(r + 1, c)];
  }
  if (c < COLS_PUERTA[0]) {
    return [codigoDe(r, c + 1), codigoDe(r, c + 2)];
  }
  return [codigoDe(r, c - 1), codigoDe(r, c - 2)];
}

export function caminoMinimo(estado: EstadoInterno, layout: Record<string, CeldaInfo>): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const codigo of TODAS_CELDAS) {
    const info = layout[codigo];
    if ((info.col === COLS_PUERTA[0] || info.col === COLS_PUERTA[1]) && info.tipo !== 'BLOQUEADA' && info.tipo !== 'NO_EXISTE') {
      dist[codigo] = INF;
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

function costoAccesoCelda(
  celda: string,
  estado: EstadoInterno,
  dist: Record<string, number>,
): number {
  const aprox = celdasAproximacion(celda);
  if (aprox.length === 0) return 0;
  const enCentro = aprox.filter(a => a in dist);
  if (enCentro.length === 0) return INF;
  let mejor = INF;
  for (const a of enCentro) {
    let costo = dist[a];
    for (const b of aprox) {
      if (b !== a) costo += estado.torres[b].length;
    }
    if (costo < mejor) mejor = costo;
  }
  return mejor;
}

export function analizar(estado: EstadoInterno, layout: Record<string, CeldaInfo>): AnalisisEstado {
  const dist = caminoMinimo(estado, layout);
  const acceso: Record<string, number> = {};
  for (const celda of TODAS_CELDAS) {
    const info = layout[celda];
    if (info.tipo === 'BLOQUEADA' || info.tipo === 'NO_EXISTE') continue;
    acceso[celda] = costoAccesoCelda(celda, estado, dist);
  }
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

// Despeje de bloqueadores y llenado por zonas, latas y pasillo central (HU-05).

import {
  CELDAS_CENTRO_SET,
  CELDAS_EMERGENCIA_SET,
  CELDAS_LATA_SECUENCIA,
  COLS_PUERTA,
  FILA_PUERTA,
  INF,
  INTERIOR_DE,
  N_COLS,
  ORDEN_BARRILES,
  ORDEN_CENTRO,
  ORDEN_EMERGENCIA_LATAS,
  PARED_DE,
  RANGO_LLENADO,
  TODAS_CELDAS,
  compararPalletMasViejoPrimero,
  esEspecial,
  skuDe,
  type CeldaInfo,
  type EstadoInterno,
  type PalletMotor,
} from './types';
import {
  analizar,
  celdasAproximacion,
  clonarEstado,
  codigoDe,
  coordsDe,
  palletsEnCamara,
  ponerEnEstado,
  quitarDeEstado,
} from './estado';
import {
  latasEnZona,
  planLatas,
  problemasLlenado,
  puedeColocar,
  seccionesDe,
  violacionesFecha,
} from './reglas';

export function bloqueadoresDe(estado: EstadoInterno, celda: string, layout: Record<string, CeldaInfo>): Set<string> {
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

export function palletsASacar(estado: EstadoInterno, fueraIds: Set<number>, layout: Record<string, CeldaInfo>): Record<string, number> {
  const marcados: Array<[string, number]> = [];
  for (const prob of problemasLlenado(estado, layout)) marcados.push([prob.celda, prob.nivel]);
  for (const { nuevo } of violacionesFecha(estado, layout)) marcados.push([nuevo.celda, nuevo.nivel]);
  for (const item of analizar(estado, layout).pallets) {
    if (fueraIds.has(item.p.id)) marcados.push([item.celda, item.nivel]);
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

export function liberarCentro(estado: EstadoInterno, salen: Record<string, number>, fueraIds: Set<number>): Record<string, number> {
  const porGuardar = estado.patio.filter(p => !fueraIds.has(p.id));
  const haySalidas = Object.values(salen).some(k => k > 0);
  if (!haySalidas && porGuardar.length === 0) return { ...salen };
  const out = { ...salen };
  for (const c of ORDEN_CENTRO) {
    if (estado.torres[c].length > 0) out[c] = estado.torres[c].length;
  }
  return out;
}

function especialesALatas(base: EstadoInterno, aGuardar: PalletMotor[], layout: Record<string, CeldaInfo>): PalletMotor[] {
  const libresD2 = Math.max(0, layout['D2'].maxNiveles - base.torres['D2'].length);
  return aGuardar.filter(p => esEspecial(p.estilo)).sort(compararPalletMasViejoPrimero).slice(libresD2);
}

export function rearmarLatas(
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
  const latasNuevas = [
    ...aGuardar.filter(p => p.envase === 'LATA' && !esEspecial(p.estilo)),
    ...especialesALatas(base, aGuardar, layout),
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
    for (const b of bloqueadoresDe(inicial, c, layout)) out[b] = inicial.torres[b].length;
  }
  return out;
}

function ubicarLatas(
  base: EstadoInterno,
  aGuardar: PalletMotor[],
  layout: Record<string, CeldaInfo>,
): { estado: EstadoInterno; resto: PalletMotor[] } | null {
  const espLatas = especialesALatas(base, aGuardar, layout);
  const espIds = new Set(espLatas.map(p => p.id));
  const latas = [...aGuardar.filter(p => p.envase === 'LATA' && !esEspecial(p.estilo)), ...espLatas];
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
  for (const celda of [...CELDAS_LATA_SECUENCIA, ...ORDEN_EMERGENCIA_LATAS]) {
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
  return { estado, resto: aGuardar.filter(p => !latasIds.has(p.id)) };
}

function excAjeno(estado: EstadoInterno, sku: string, layout: Record<string, CeldaInfo>): number {
  return analizar(estado, layout).pallets
    .filter(x => !esEspecial(x.p.estilo) && skuDe(x.p) !== sku)
    .reduce((acc, x) => acc + x.dig, 0);
}

function celdasLibresParaPetainer(estado: EstadoInterno, layout: Record<string, CeldaInfo>): number {
  let count = 0;
  for (const c of TODAS_CELDAS) {
    const info = layout[c];
    if (info.tipo !== 'BARRILES' && info.tipo !== 'MIXTA' && info.tipo !== 'EXTRA') continue;
    const torre = estado.torres[c];
    if (torre.length >= info.maxNiveles) continue;
    if (torre.length > 0 && (torre[torre.length - 1].envase === 'LATA' || torre[torre.length - 1].envase === 'PETAINER')) {
      continue;
    }
    count++;
  }
  return count;
}

function puedeColocarConReserva(
  estado: EstadoInterno,
  celda: string,
  p: PalletMotor,
  layout: Record<string, CeldaInfo>,
  petainersPendientes: number,
): boolean {
  if (!puedeColocar(estado, celda, p, layout)) return false;
  if (petainersPendientes <= 0 || p.envase === 'PETAINER' || p.envase === 'LATA' || esEspecial(p.estilo)) {
    return true;
  }
  const llenaTorre = estado.torres[celda].length + 1 >= layout[celda].maxNiveles;
  if (!llenaTorre) return true;
  return celdasLibresParaPetainer(estado, layout) - 1 >= petainersPendientes;
}

function candidatosPosicion(
  estado: EstadoInterno,
  p: PalletMotor,
  layout: Record<string, CeldaInfo>,
  petainersPendientes = 0,
): string[] {
  const seccion = seccionesDe(p).filter(c => puedeColocarConReserva(estado, c, p, layout, petainersPendientes));
  if (esEspecial(p.estilo) && seccion.includes('D2')) return ['D2'];
  const laterales = seccion.filter(c => estado.torres[c].length === 0 && (!(c in PARED_DE) || estado.torres[PARED_DE[c]].length > 0));
  if (laterales.length > 0) return laterales;
  const vaciasSeccion = seccion.filter(c => estado.torres[c].length === 0);
  if (vaciasSeccion.length > 0) return vaciasSeccion;
  if (!esEspecial(p.estilo) && p.envase !== 'LATA') {
    const sku = skuDe(p);
    const apilables = seccion.filter(c => {
      const torre = estado.torres[c];
      return torre.length > 0 && (skuDe(torre[torre.length - 1]) !== sku || torre[torre.length - 1].envasado >= p.envasado);
    });
    if (apilables.length > 0) return apilables;
  }
  const centro = [...ORDEN_CENTRO].filter(c => estado.torres[c].length === 0 && puedeColocarConReserva(estado, c, p, layout, petainersPendientes));
  const propias = centro.filter(c => layout[c].tipo === 'LATAS');
  return (propias.length > 0 ? propias : centro).slice(0, 1);
}

function elegirMejorDestino(
  estado: EstadoInterno,
  p: PalletMotor,
  sku: string,
  opciones: string[],
  llena: boolean,
  layout: Record<string, CeldaInfo>,
): string {
  const excAntes = excAjeno(estado, sku, layout);
  const clave = (c: string) => {
    const next = ponerEnEstado(estado, c, p);
    return [
      violacionesFecha(next, layout).length,
      llena ? RANGO_LLENADO[c] : 0,
      excAjeno(next, sku, layout) - excAntes,
      RANGO_LLENADO[c],
    ];
  };
  return opciones.reduce((mejor, c) => {
    const kM = clave(mejor);
    const kC = clave(c);
    for (let i = 0; i < kM.length; i++) {
      if (kC[i] !== kM[i]) return kC[i] < kM[i] ? c : mejor;
    }
    return mejor;
  }, opciones[0]);
}

function llenarZonas(base: EstadoInterno, aGuardar: PalletMotor[], layout: Record<string, CeldaInfo>): EstadoInterno | null {
  let estado = clonarEstado(base);
  const especiales = aGuardar.filter(p => esEspecial(p.estilo));
  const latas = aGuardar.filter(p => !esEspecial(p.estilo) && p.envase === 'LATA');
  const barrilesRegulares = aGuardar.filter(p => !esEspecial(p.estilo) && p.envase !== 'LATA' && p.envase !== 'PETAINER');
  const petainers = aGuardar.filter(p => !esEspecial(p.estilo) && p.envase === 'PETAINER');
  // Los Petainers van al final (siempre al tope) para nunca sellar celdas que requieren barriles regulares.
  const secciones: Array<{ pallets: PalletMotor[]; reservaPetainers: number }> = [
    { pallets: especiales, reservaPetainers: 0 },
    { pallets: latas, reservaPetainers: 0 },
    { pallets: barrilesRegulares, reservaPetainers: petainers.length },
    { pallets: petainers, reservaPetainers: 0 },
  ];
  const enZona = ORDEN_BARRILES.reduce((acc, c) => acc + estado.torres[c].length, 0);
  const totalBarriles = barrilesRegulares.length + petainers.length;
  const altura = Math.min(4, Math.max(1, Math.ceil((totalBarriles + enZona) / ORDEN_BARRILES.length)));

  for (const { pallets, reservaPetainers } of secciones) {
    const grupos = new Map<string, PalletMotor[]>();
    for (const p of pallets) {
      const s = skuDe(p);
      const arr = grupos.get(s) ?? [];
      arr.push(p);
      grupos.set(s, arr);
    }
    const skus = [...grupos.keys()].sort((a, b) => {
      const ga = grupos.get(a)!;
      const gb = grupos.get(b)!;
      if (gb.length !== ga.length) return gb.length - ga.length;
      const minA = ga.reduce((m, x) => (x.envasado < m ? x.envasado : m), '9999-99-99');
      const minB = gb.reduce((m, x) => (x.envasado < m ? x.envasado : m), '9999-99-99');
      return minA !== minB ? minA.localeCompare(minB) : a.localeCompare(b);
    });

    for (const sku of skus) {
      let torreActual: string | null = null;
      const restantes = [...grupos.get(sku)!].sort((a, b) => -compararPalletMasViejoPrimero(a, b));
      while (restantes.length > 0) {
        const p = restantes[0];
        const limite = torreActual ? layout[torreActual].maxNiveles : 0;
        const completa = torreActual !== null && (restantes.length + estado.torres[torreActual].length >= limite);
        const tope = completa ? limite : altura;
        let destino: string;
        if (torreActual && estado.torres[torreActual].length < tope && puedeColocarConReserva(estado, torreActual, p, layout, reservaPetainers)) {
          destino = torreActual;
        } else {
          let opciones = candidatosPosicion(estado, p, layout, reservaPetainers);
          if (opciones.length === 0) {
            opciones = TODAS_CELDAS.filter(c => {
              const torre = estado.torres[c];
              if (torre.length === 0 || !puedeColocarConReserva(estado, c, p, layout, reservaPetainers)) return false;
              const topeP = torre[torre.length - 1];
              return skuDe(topeP) !== sku || topeP.envasado >= p.envasado;
            });
          }
          if (opciones.length === 0) return null;
          const maxCap = Math.max(...opciones.map(c => layout[c].maxNiveles));
          destino = elegirMejorDestino(estado, p, sku, opciones, restantes.length >= maxCap, layout);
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
  for (const item of analizar(estado, layout).pallets) exc.set(`${item.celda}:${item.nivel}`, item.dig);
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
      const eb = exc.get(`${b.celda}:${b.nivel}`) ?? 0;
      const ea = exc.get(`${a.celda}:${a.nivel}`) ?? 0;
      return eb !== ea ? eb - ea : a.nivel - b.nivel;
    });
    for (let i = 0; i < slotsOrdenados.length; i++) {
      const { celda, nivel } = slotsOrdenados[i];
      resultado.torres[celda][nivel] = pallets[i];
    }
  }
  return resultado;
}

function colocarConReglaPasillo(
  base: EstadoInterno,
  aGuardar: PalletMotor[],
  nPasillo: number,
  layout: Record<string, CeldaInfo>,
): EstadoInterno | null {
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
    .slice(0, nPasillo);
  const viejosIds = new Set(viejos.map(p => p.id));
  let estado = llenarZonas(base, aGuardar.filter(p => !viejosIds.has(p.id)), layout);
  if (!estado) return null;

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
    if (opciones.length === 0) return null;
    const clave = (c: string) => [
      CELDAS_CENTRO_SET.has(c) && !alPasillo ? 1 : 0,
      problemasLlenado(ponerEnEstado(estado!, c, p), layout).length,
      CELDAS_CENTRO_SET.has(c) ? 1 : 0,
      RANGO_LLENADO[c],
    ];
    const destino = opciones.reduce((mejor, c) => {
      const kM = clave(mejor);
      const kC = clave(c);
      for (let i = 0; i < kM.length; i++) {
        if (kC[i] !== kM[i]) return kC[i] < kM[i] ? c : mejor;
      }
      return mejor;
    }, opciones[0]);
    estado = ponerEnEstado(estado, destino, p);
  }
  return estado;
}

export function llenar(baseOriginal: EstadoInterno, aGuardarOriginal: PalletMotor[], layout: Record<string, CeldaInfo>): EstadoInterno | null {
  const resLatas = ubicarLatas(baseOriginal, aGuardarOriginal, layout);
  if (!resLatas) return null;
  const { estado: base, resto: aGuardar } = resLatas;
  const final = llenarZonas(base, aGuardar, layout);
  if (!final) return null;

  const nuevosPasillo = [...ORDEN_CENTRO].flatMap(c =>
    final.torres[c].slice(base.torres[c].length).filter(p => !esEspecial(p.estilo) && p.envase !== 'LATA'),
  );
  if (nuevosPasillo.length === 0) return repartirPorFecha(baseOriginal, final, layout);

  const conPasillo = colocarConReglaPasillo(base, aGuardar, nuevosPasillo.length, layout);
  if (!conPasillo) return repartirPorFecha(baseOriginal, final, layout);
  const repartido = repartirPorFecha(baseOriginal, conPasillo, layout);
  if (violacionesFecha(repartido, layout).length > 0 || problemasLlenado(repartido, layout).length > 0) {
    return repartirPorFecha(baseOriginal, final, layout);
  }
  return repartido;
}

export function pasilloFaltan(estado: EstadoInterno): string[] {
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
    if (!ps.some(p => p.envasado === fechaMin && enPasilloIds.has(p.id))) faltan.push(sku);
  }
  return faltan;
}

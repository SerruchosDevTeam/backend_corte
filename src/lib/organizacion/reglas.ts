// Reglas físicas, evaluación de orden, agrupación de latas, desborde y validación de entrada (HU-05).

import {
  CELDAS_CENTRO_SET,
  CELDAS_EMERGENCIA_SET,
  CELDAS_LATA_SECUENCIA,
  CELDAS_LATA_SET,
  FILAS_LATAS,
  ORDEN_BARRILES,
  ORDEN_CENTRO,
  ORDEN_EMERGENCIA_LATAS,
  ORDEN_LATAS,
  OrganizacionValidationError,
  PARED_DE,
  PRIORIDAD_QUEDARSE,
  TODAS_CELDAS,
  compararPalletMasViejoPrimero,
  esEspecial,
  etiquetaPallet,
  hoyChileIso,
  limiteHorasDe,
  normalizarEnvase,
  normalizarEstilo,
  skuDe,
  type AlertaOrganizacion,
  type CeldaInfo,
  type EntradaCamaraItem,
  type EstadoInterno,
  type PalletMotor,
} from './types';
import { analizar, clonarEstado, coordsDe, palletsEnCamara } from './estado';

export interface ConflictoFecha {
  viejo: { p: PalletMotor; celda: string; nivel: number; dig: number };
  nuevo: { p: PalletMotor; celda: string; nivel: number; dig: number };
}

export interface ProblemaLlenado {
  p: PalletMotor;
  celda: string;
  nivel: number;
  motivo: string;
}

export interface DecisionFuera {
  fueraIds: Set<number>;
  celdasEmergenciaLatas: string[];
  avisos: AlertaOrganizacion[];
}

export function d2Lleno(estado: EstadoInterno, layout: Record<string, CeldaInfo>): boolean {
  return estado.torres['D2'].length >= layout['D2'].maxNiveles;
}

export function puedeColocar(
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
  if (info.tipo === 'AUXILIAR') return esEspecial(p.estilo);
  if (esEspecial(p.estilo)) return info.tipo === 'LATAS' && torre.length === 0 && d2Lleno(estado, layout);
  if (p.envase === 'LATA') {
    if (torre.length > 0) return false;
    if (info.tipo === 'LATAS') return true;
    return permitirEmergenciaLatas && CELDAS_EMERGENCIA_SET.has(celda);
  }
  return info.tipo === 'BARRILES' || info.tipo === 'MIXTA' || info.tipo === 'EXTRA';
}

export function admiteZona(
  celda: string,
  p: PalletMotor,
  layout: Record<string, CeldaInfo>,
  permitirEmergenciaLatas = false,
): boolean {
  const tipo = layout[celda].tipo;
  if (tipo === 'AUXILIAR') return esEspecial(p.estilo);
  if (esEspecial(p.estilo)) return tipo === 'LATAS';
  if (p.envase === 'LATA') return tipo === 'LATAS' || (permitirEmergenciaLatas && CELDAS_EMERGENCIA_SET.has(celda));
  return tipo === 'BARRILES' || tipo === 'MIXTA' || tipo === 'EXTRA';
}

export function seccionesDe(p: PalletMotor): string[] {
  if (esEspecial(p.estilo)) return ['D2', ...ORDEN_LATAS];
  if (p.envase === 'LATA') return [...ORDEN_LATAS];
  return [...ORDEN_BARRILES];
}

export function violacionesFecha(estado: EstadoInterno, layout: Record<string, CeldaInfo>): ConflictoFecha[] {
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

function planLatasMasDeTresGrupos(
  orden: string[],
  grupos: Map<string, PalletMotor[]>,
): Record<string, string> {
  const plan: Record<string, string> = {};
  const esSkuEspecial = (sku: string) => esEspecial(sku.split('::')[0] ?? '');
  const normalesCeldas = [...CELDAS_LATA_SECUENCIA];
  const totalTodos = orden.reduce((acc, s) => acc + grupos.get(s)!.length, 0);

  if (totalTodos <= normalesCeldas.length) {
    let idx = 0;
    for (const s of orden) {
      for (let k = 0; k < grupos.get(s)!.length; k++) plan[normalesCeldas[idx++]] = s;
    }
    return plan;
  }

  const totalEsp = orden.filter(esSkuEspecial).reduce((acc, s) => acc + grupos.get(s)!.length, 0);
  const cupoNormales = Math.max(0, normalesCeldas.length - totalEsp);
  const celdasNormales = [...normalesCeldas.slice(0, cupoNormales), ...ORDEN_EMERGENCIA_LATAS];
  const celdasEspeciales = normalesCeldas.slice(cupoNormales);

  let idxNorm = 0;
  let idxEsp = 0;
  for (const s of orden) {
    const esp = esSkuEspecial(s);
    for (let k = 0; k < grupos.get(s)!.length; k++) {
      if (esp && idxEsp < celdasEspeciales.length) plan[celdasEspeciales[idxEsp++]] = s;
      else if (!esp && idxNorm < celdasNormales.length) plan[celdasNormales[idxNorm++]] = s;
    }
  }
  return plan;
}

function asignarFilasLatas(
  orden: string[],
  grupos: Map<string, PalletMotor[]>,
  actual?: EstadoInterno,
): Record<string, number[]> {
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
    if (!filasDe[s]) filasDe[s] = disponibles.splice(0, filasPorGrupo[s]);
  }
  return filasDe;
}

export function planLatas(pallets: PalletMotor[], actual?: EstadoInterno): Record<string, string> {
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

  if (orden.length > 3) return planLatasMasDeTresGrupos(orden, grupos);

  const filasDe = asignarFilasLatas(orden, grupos, actual);
  const plan: Record<string, string> = {};
  const sobran: string[] = [];

  for (const s of orden) {
    const propias = [...filasDe[s]].sort((a, b) => a - b).map(i => FILAS_LATAS[i]);
    const celdas = [...propias.flatMap(f => [f[0], f[1]]), ...propias.map(f => f[2])];
    const n = grupos.get(s)!.length;
    for (const c of celdas.slice(0, n)) plan[c] = s;
    for (let k = celdas.length; k < n; k++) sobran.push(s);
  }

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

export function latasEnZona(estado: EstadoInterno): PalletMotor[] {
  const out: PalletMotor[] = [];
  for (const c of CELDAS_LATA_SECUENCIA) out.push(...estado.torres[c]);
  for (const c of ORDEN_EMERGENCIA_LATAS) {
    for (const p of estado.torres[c]) {
      if (p.envase === 'LATA' && !esEspecial(p.estilo)) out.push(p);
    }
  }
  return out;
}

function revisarCeldaEmergenciaLata(
  estado: EstadoInterno,
  celda: string,
  latasZonaLlena: boolean,
): string | null {
  if (!latasZonaLlena) {
    const libre = CELDAS_LATA_SECUENCIA.find(c => estado.torres[c].length === 0);
    return `ocupa el centro con lugar en su zona (${libre})`;
  }
  const idxEm = ORDEN_EMERGENCIA_LATAS.indexOf(celda as typeof ORDEN_EMERGENCIA_LATAS[number]);
  const huecoEm = ORDEN_EMERGENCIA_LATAS.slice(0, idxEm).find(c => estado.torres[c].length === 0);
  return huecoEm ? `deja un hueco en el centro en ${huecoEm}` : null;
}

function revisarCeldaCentroBarril(
  estado: EstadoInterno,
  p: PalletMotor,
  celda: string,
  layout: Record<string, CeldaInfo>,
): string | null {
  const sku = skuDe(p);
  const libre = seccionesDe(p).find(c => {
    if (!puedeColocar(estado, c, p, layout)) return false;
    const torre = estado.torres[c];
    return torre.length === 0 || skuDe(torre[torre.length - 1]) !== sku || torre[torre.length - 1].envasado >= p.envasado;
  });
  if (libre) return `ocupa el centro con lugar en su zona (${libre})`;
  const [row, col] = coordsDe(celda);
  const hueco = [...ORDEN_CENTRO].find(c => {
    const [r2, c2] = coordsDe(c);
    return c2 === col && r2 < row && estado.torres[c].length === 0 && admiteZona(c, p, layout);
  });
  return hueco ? `deja un hueco en el centro en ${hueco}` : null;
}

export function problemasLlenado(estado: EstadoInterno, layout: Record<string, CeldaInfo>): ProblemaLlenado[] {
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
      const motivo = revisarCeldaEmergenciaLata(estado, celda, latasZonaLlena);
      if (motivo) out.push({ p, celda, nivel, motivo });
    } else if (CELDAS_CENTRO_SET.has(celda)) {
      const motivo = revisarCeldaCentroBarril(estado, p, celda, layout);
      if (motivo) out.push({ p, celda, nivel, motivo });
    }
  }

  const plan = planLatas(latasEnZona(estado), estado);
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

export function revisarOrden(estado: EstadoInterno, layout: Record<string, CeldaInfo>): string[] {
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

function compararSalidaBarril(a: PalletMotor, b: PalletMotor): number {
  const prioA = PRIORIDAD_QUEDARSE.indexOf(normalizarEstilo(a.estilo) as typeof PRIORIDAD_QUEDARSE[number]);
  const prioB = PRIORIDAD_QUEDARSE.indexOf(normalizarEstilo(b.estilo) as typeof PRIORIDAD_QUEDARSE[number]);
  if (prioA !== prioB) return prioB - prioA;
  if (a.envasado !== b.envasado) return b.envasado.localeCompare(a.envasado);
  if (a.horasFuera !== b.horasFuera) return a.horasFuera - b.horasFuera;
  return b.id - a.id;
}

function decidirFueraLatasYEspeciales(
  todos: PalletMotor[],
  layout: Record<string, CeldaInfo>,
  fueraIds: Set<number>,
  avisos: AlertaOrganizacion[],
): string[] {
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
  for (const p of especiales.slice(capAux + nCeldasLatas)) fueraIds.add(p.id);

  const latas = todos.filter(p => !esEspecial(p.estilo) && p.envase === 'LATA');
  const libresLatas = Math.max(0, nCeldasLatas - enLatas.length);
  const sobranLatas = Math.max(0, latas.length - libresLatas);
  const celdasEmergencia = ORDEN_EMERGENCIA_LATAS.slice(0, Math.min(sobranLatas, ORDEN_EMERGENCIA_LATAS.length));
  if (celdasEmergencia.length > 0) {
    avisos.push({
      tipo: 'emergencia_latas',
      severidad: 'advertencia',
      mensaje: `Latas en modo emergencia: ${celdasEmergencia.length} ${celdasEmergencia.length === 1 ? 'pallet usa' : 'pallets usan'} ${celdasEmergencia.join(', ')} (nivel 1, ocupando toda la torre).`,
    });
  }
  const sobranPatio = Math.max(0, sobranLatas - celdasEmergencia.length);
  if (sobranPatio > 0) {
    const ordenSalida = [...latas].sort((a, b) =>
      b.envasado.localeCompare(a.envasado) || (a.horasFuera - b.horasFuera) || (b.id - a.id),
    );
    for (const p of ordenSalida.slice(0, sobranPatio)) fueraIds.add(p.id);
    avisos.push({
      tipo: 'latas_patio',
      severidad: 'critica',
      mensaje: `No caben ${sobranPatio} ${sobranPatio === 1 ? 'pallet' : 'pallets'} de latas ni en emergencia (D3 y columna 4): quedan en el patio los más nuevos.`,
    });
  }
  return celdasEmergencia;
}

function decidirFueraBarriles(
  todos: PalletMotor[],
  layout: Record<string, CeldaInfo>,
  celdasEmergencia: string[],
  fueraIds: Set<number>,
  avisos: AlertaOrganizacion[],
): void {
  const usadasEmergencia = new Set<string>(celdasEmergencia);
  const celdasBarriles = TODAS_CELDAS.filter(c => {
    const t = layout[c].tipo;
    return (t === 'BARRILES' || t === 'MIXTA' || t === 'EXTRA') && !usadasEmergencia.has(c);
  });
  const capBarriles = celdasBarriles.reduce((acc, c) => acc + layout[c].maxNiveles, 0);

  let barriles = todos.filter(p => !esEspecial(p.estilo) && p.envase !== 'LATA');
  const petainers = barriles.filter(p => p.envase === 'PETAINER').sort(compararSalidaBarril);
  if (petainers.length > celdasBarriles.length) {
    const excedente = petainers.length - celdasBarriles.length;
    for (const p of petainers.slice(0, excedente)) fueraIds.add(p.id);
    avisos.push({
      tipo: 'capacidad',
      severidad: 'advertencia',
      mensaje: `Solo caben ${celdasBarriles.length} Petainer (no admiten nada encima): ${excedente} quedan en el patio.`,
    });
    barriles = barriles.filter(p => !fueraIds.has(p.id));
  }

  const sobranBarriles = barriles.length - capBarriles;
  if (sobranBarriles > 0) {
    for (const p of [...barriles].sort(compararSalidaBarril).slice(0, sobranBarriles)) {
      fueraIds.add(p.id);
    }
    avisos.push({
      tipo: 'capacidad',
      severidad: 'advertencia',
      mensaje: `Faltan ${sobranBarriles} lugares para barriles: quedan afuera según prioridad Stout → Ámbar → IPA → Lager.`,
    });
  }
}

export function decidirFuera(estado: EstadoInterno, layout: Record<string, CeldaInfo>): DecisionFuera {
  const avisos: AlertaOrganizacion[] = [];
  const todos = [...palletsEnCamara(estado).map(x => x.p), ...estado.patio];
  const fueraIds = new Set<number>();

  const celdasEmergenciaLatas = decidirFueraLatasYEspeciales(todos, layout, fueraIds, avisos);
  decidirFueraBarriles(todos, layout, celdasEmergenciaLatas, fueraIds, avisos);

  for (const p of estado.patio) {
    const limite = limiteHorasDe(p);
    if (p.horasFuera >= limite) {
      avisos.push({
        tipo: 'horas_fuera',
        severidad: 'critica',
        palletId: p.id,
        mensaje: `${etiquetaPallet(p)} lleva ${Math.round(p.horasFuera * 10) / 10} h fuera y superó el límite de ${limite} h.`,
      });
    } else if (fueraIds.has(p.id)) {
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

function validarPalletEntrada(p: PalletMotor, hoyIso: string): void {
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
}

export function validarYConstruirEstado(
  enCamara: EntradaCamaraItem[],
  enPatio: PalletMotor[],
  layout: Record<string, CeldaInfo>,
  hoyIso = hoyChileIso(),
): { estado: EstadoInterno; avisosDatos: AlertaOrganizacion[] } {
  const avisosDatos: AlertaOrganizacion[] = [];
  const porCelda = new Map<string, Array<{ nivel: number; pallet: PalletMotor }>>();

  for (const item of enCamara) {
    validarPalletEntrada(item.pallet, hoyIso);
    const codigo = item.celda.trim().toUpperCase();
    const info = layout[codigo];
    if (!info || info.tipo === 'BLOQUEADA' || info.tipo === 'NO_EXISTE') {
      throw new OrganizacionValidationError(`La posición ${codigo} no existe o está bloqueada.`);
    }
    const lista = porCelda.get(codigo) ?? [];
    lista.push({ nivel: item.nivel, pallet: item.pallet });
    porCelda.set(codigo, lista);
  }
  for (const p of enPatio) validarPalletEntrada(p, hoyIso);

  const torres: Record<string, PalletMotor[]> = Object.fromEntries(TODAS_CELDAS.map(c => [c, []]));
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

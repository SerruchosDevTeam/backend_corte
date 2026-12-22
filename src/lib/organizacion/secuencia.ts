// Secuencia de traslados, motor iterativo y punto de entrada planificarOrganizacion (HU-05 / HU-15).

import {
  CELDAS_CENTRO_SET,
  INTERIOR_DE,
  ORDEN_LLENADO,
  OrganizacionValidationError,
  PATIO,
  RANGO_LLENADO,
  TODAS_CELDAS,
  compararPalletMasViejoPrimero,
  crearLayoutDefecto,
  esEspecial,
  skuDe,
  type CeldaInfo,
  type EntradaCamaraItem,
  type EstadoInterno,
  type PalletMotor,
  type PasoOrganizacion,
  type ResultadoPlanOrganizacion,
} from './types';
import {
  analizar,
  clonarEstado,
  coordsDe,
  distanciaPuerta,
  palletsEnCamara,
  ponerEnEstado,
  quitarDeEstado,
  snapshotDe,
  torresIguales,
} from './estado';
import {
  decidirFuera,
  puedeColocar,
  revisarOrden,
  validarYConstruirEstado,
  violacionesFecha,
} from './reglas';
import {
  bloqueadoresDe,
  liberarCentro,
  llenar,
  palletsASacar,
  pasilloFaltan,
  rearmarLatas,
} from './llenado';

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

function optimizarDirectos(
  inicial: EstadoInterno,
  pasosIniciales: RawMove[],
  final: EstadoInterno,
  layout: Record<string, CeldaInfo>,
): RawMove[] {
  let pasos = [...pasosIniciales];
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

function generarSecuencia(
  inicial: EstadoInterno,
  salen: Record<string, number>,
  final: EstadoInterno,
  layout: Record<string, CeldaInfo>,
): RawMove[] | null {
  let estado = clonarEstado(inicial);
  const pasos: RawMove[] = [];
  const pendientes: Record<string, number> = { ...salen };

  while (Object.values(pendientes).some(k => k > 0)) {
    const an = analizar(estado, layout);
    const listas = Object.entries(pendientes).filter(([c, k]) => k > 0 && an.acceso[c] === 0).map(([c]) => c);
    if (listas.length === 0) return null;
    listas.sort((a, b) => {
      const ca = CELDAS_CENTRO_SET.has(a) ? 0 : 1;
      const cb = CELDAS_CENTRO_SET.has(b) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const [ra, colA] = coordsDe(a);
      const [rb, colB] = coordsDe(b);
      return rb !== ra ? rb - ra : colA - colB;
    });
    const celda = listas[0];
    const p = estado.torres[celda][estado.torres[celda].length - 1];
    pasos.push({ origen: celda, destino: PATIO, pallet: p });
    estado = ponerEnEstado(quitarDeEstado(estado, celda, p.id).nuevo, PATIO, p);
    pendientes[celda] -= 1;
  }

  const faltan: Record<string, PalletMotor[]> = {};
  for (const c of TODAS_CELDAS) {
    if (layout[c].tipo === 'BLOQUEADA' || layout[c].tipo === 'NO_EXISTE') continue;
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
      return ca !== cb ? ca - cb : RANGO_LLENADO[a] - RANGO_LLENADO[b];
    });
    const celda = listas[0];
    const p = faltan[celda].shift()!;
    pasos.push({ origen: PATIO, destino: celda, pallet: p });
    estado = ponerEnEstado(quitarDeEstado(estado, PATIO, p.id).nuevo, celda, p);
  }

  return optimizarDirectos(inicial, pasos, final, layout);
}

function extraerBaseYGuardar(inicial: EstadoInterno, salen: Record<string, number>, fueraIds: Set<number>) {
  let base = clonarEstado(inicial);
  const sacados: PalletMotor[] = [...inicial.patio];
  for (const [c, k] of Object.entries(salen)) {
    const torre = inicial.torres[c];
    for (let i = torre.length - 1; i >= torre.length - k; i--) {
      base = quitarDeEstado(base, c, torre[i].id).nuevo;
      sacados.push(torre[i]);
    }
  }
  base.patio = [];
  const aGuardar = sacados.filter(p => !fueraIds.has(p.id)).sort(compararPalletMasViejoPrimero);
  return { base, aGuardar };
}

function interioresBloqueandoPared(base: EstadoInterno, final: EstadoInterno): string[] {
  const bloqueadas: string[] = [];
  for (const [pared, interior] of Object.entries(INTERIOR_DE)) {
    if (final.torres[pared].length > base.torres[pared].length && base.torres[interior].length > 0) {
      bloqueadas.push(interior);
    }
  }
  return bloqueadas;
}

function agregarCeldasYBloqueadores(
  inicial: EstadoInterno,
  salen: Record<string, number>,
  celdas: string[],
  layout: Record<string, CeldaInfo>,
): Record<string, number> {
  const nuevos = { ...salen };
  for (const celda of celdas) {
    nuevos[celda] = inicial.torres[celda].length;
    for (const b of bloqueadoresDe(inicial, celda, layout)) {
      nuevos[b] = inicial.torres[b].length;
    }
  }
  return nuevos;
}

function expandirSalidasPorPasillo(
  inicial: EstadoInterno,
  final: EstadoInterno,
  salen: Record<string, number>,
  layout: Record<string, CeldaInfo>,
): Record<string, number> {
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
  return nuevos;
}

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
    const { base, aGuardar } = extraerBaseYGuardar(inicial, salen, fueraIds);
    final = llenar(base, aGuardar, layout);
    const conflictos = final ? violacionesFecha(final, layout) : [];

    if (final && conflictos.length === 0) {
      const bloqueadasPared = interioresBloqueandoPared(base, final);
      if (bloqueadasPared.length > 0) {
        salen = liberarCentro(inicial, agregarCeldasYBloqueadores(inicial, salen, bloqueadasPared, layout), fueraIds);
        continue;
      }

      const enFinalIds = new Set(palletsEnCamara(final).map(x => x.p.id));
      const todos = [...palletsEnCamara(inicial).map(x => x.p), ...inicial.patio];
      final.patio = todos.filter(p => !enFinalIds.has(p.id)).sort(compararPalletMasViejoPrimero);
      const seq = generarSecuencia(inicial, salen, final, layout);
      if (seq) {
        mejor = { final, salen: { ...salen }, pasos: seq };
        pasosValidos = seq;
        if (!Object.values(salen).some(k => k > 0) && aGuardar.length === 0) break;
        const nuevos = expandirSalidasPorPasillo(inicial, final, salen, layout);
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
      const siguiente = [...ORDEN_LLENADO].reverse().find(c => inicial.torres[c].length > 0 && (nuevos[c] ?? 0) < inicial.torres[c].length);
      if (!siguiente) break;
      salen = liberarCentro(inicial, agregarCeldasYBloqueadores(inicial, nuevos, [siguiente], layout), fueraIds);
      continue;
    }
    salen = liberarCentro(inicial, nuevos, fueraIds);
  }

  if (
    mejor &&
    (!final || !pasosValidos || violacionesFecha(final, layout).length > 0 || pasilloFaltan(final).length > pasilloFaltan(mejor.final).length)
  ) {
    final = mejor.final;
    salen = mejor.salen;
    pasosValidos = mejor.pasos;
  }
  if (!final || !pasosValidos) return null;

  return { pasos: pasosValidos, final, palletsSalen: Object.values(salen).reduce((a, b) => a + b, 0) };
}

function planOrdenPatio(inicial: EstadoInterno, fueraIds: Set<number>, layout: Record<string, CeldaInfo>): number | null {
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
  return arreglo ? ingresos + arreglo.pasos.length : null;
}

function notaDePaso(m: RawMove, esEmergencia: boolean, temporal: boolean): string {
  if (esEmergencia) return `Lata en posición de emergencia (${m.destino} · nivel 1)`;
  if (temporal) return 'Temporal, se vuelve a mover';
  if (m.destino === PATIO) return 'Sale al patio';
  if (m.origen === PATIO) return 'Entra desde patio';
  return 'Reubicación directa';
}

function enriquecerPasos(
  inicial: EstadoInterno,
  rawPasos: RawMove[],
  emergenciaSet: Set<string>,
): PasoOrganizacion[] {
  let sim = clonarEstado(inicial);
  return rawPasos.map((m, idx) => {
    if (m.origen === m.destino) {
      throw new OrganizacionValidationError(`Error interno de secuencia: paso ${idx + 1} intenta mover ${m.pallet.lote} al mismo origen (${m.origen}).`);
    }
    const nivelOrigen = m.origen === PATIO ? null : sim.torres[m.origen].length;
    const intermedio = quitarDeEstado(sim, m.origen, m.pallet.id).nuevo;
    const nivelDestino = m.destino === PATIO ? null : intermedio.torres[m.destino].length + 1;
    const temporal = rawPasos.slice(idx + 1).some(sig => sig.origen === m.destino && sig.pallet.id === m.pallet.id);
    const esEmergencia = m.pallet.envase === 'LATA' && !esEspecial(m.pallet.estilo) && emergenciaSet.has(m.destino);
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
      nota: notaDePaso(m, esEmergencia, temporal),
    };
  });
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
  const plan = ejecutarPlanInterno(inicial, fueraIds, layout);
  if (!plan) {
    throw new OrganizacionValidationError('No se pudo generar un plan válido para el estado actual de la cámara. Avisa al PO.');
  }

  const pasos = enriquecerPasos(inicial, plan.pasos, new Set<string>(celdasEmergenciaLatas));
  const alertasOrdenFinal = revisarOrden(plan.final, layout);
  const basePatio = planOrdenPatio(inicial, fueraIds, layout);
  const enCamaraCount = palletsEnCamara(inicial).length;
  const entranCount = inicial.patio.filter(p => !fueraIds.has(p.id)).length;
  const baseVaciar = 2 * enCamaraCount + entranCount;

  return {
    ordenadaInicial: alertasOrdenInicial.length === 0,
    ordenadaFinal: alertasOrdenFinal.length === 0,
    traslados: pasos.length,
    ahorroVsPatio: basePatio === null ? null : basePatio - pasos.length,
    basePatio,
    ahorroVsVaciar: baseVaciar - pasos.length,
    baseVaciar,
    duracionMs: Math.round((performance.now() - t0) * 100) / 100,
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

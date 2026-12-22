import type { Prisma, PrismaClient } from '@prisma/client';
import { mapEstadoToFrontend } from '../lib/mappers';
import { prisma } from '../lib/prisma';
import {
  DESTINO_ARMADO_BODEGA_2,
  DESTINO_DESARMADO_BODEGA_2,
  DESTINO_ELIMINACION_PATIO,
  DESTINO_TRASPASO_PATIO,
} from '../lib/movimientos';

const INCLUDE_MOVIMIENTO = {
  usuario: { select: { nombre: true, apellidoPaterno: true } },
  pallet: { include: { lote: { include: { tipoCerveza: true } } } },
  posicionOrigen: { include: { bodega: true } },
  posicionDestino: { include: { bodega: true } },
} as const;
const INCLUDE_AUDITORIA = { usuario: { select: { nombre: true, apellidoPaterno: true } } } as const;

type MovimientoConDatos = Prisma.MovimientoGetPayload<{ include: typeof INCLUDE_MOVIMIENTO }>;
type AuditoriaConUsuario = Prisma.AuditoriaGetPayload<{ include: typeof INCLUDE_AUDITORIA }>;
type TipoEventoMovimiento = 'Ingreso' | 'Despacho' | 'Movimiento' | 'Eliminación';

type PosicionConBodega = {
  espacioFisico: string | null;
  fila: string;
  columna: string;
  nivel: number;
  bodega?: { nombre: string; tipo: string };
};

type IngresoDetalle = { lote: string; estilo: string; envase: string; cantidad: number };
type Cambio = { campo: string; antes: string; despues: string };
type EventoAuditoria = {
  id: string;
  tipo: 'Ingreso' | 'Edición' | 'Eliminación';
  lote: string;
  estilo: string;
  fechaHora: string;
  descripcion: string;
  usuario: string;
  cantidad: number;
  unidad: string;
};
type EdicionDetalle = IngresoDetalle & {
  alcance: 'pallet' | 'lote';
  pallets: number;
  cambios: Cambio[];
  nota: boolean;
  notasModificadas?: number;
};

interface DescripcionMovContext {
  movimiento: MovimientoConDatos;
  tipo: TipoEventoMovimiento;
  origen: string;
  destino: string;
  destinoPosicion: string | null;
}

// Acciones de auditoría que se muestran en el Registro. Las demás (por ejemplo
// FECHA_ENVASADO o PRESERVAR_NOTA) guardan datos de apoyo y no son eventos para el usuario.
const ACCIONES_REGISTRO = ['INGRESO_PATIO', 'EDITAR', 'ELIMINAR'];

const TIPO_POR_DESTINO: Record<string, TipoEventoMovimiento> = {
  [DESTINO_ELIMINACION_PATIO]: 'Eliminación',
  [DESTINO_ARMADO_BODEGA_2]: 'Ingreso',
  [DESTINO_TRASPASO_PATIO]: 'Movimiento',
  [DESTINO_DESARMADO_BODEGA_2]: 'Movimiento',
};

// Solo pallets activos y despachados; excluye ELIMINADO aunque el enum llegue luego con HU-09.
const ESTADOS_VISIBLES_LOTE: ('PATIO' | 'EN_CAMARA' | 'EN_CAMION' | 'DESPACHADO' | 'ENTREGADO' | 'RESERVADO')[] = [
  'PATIO',
  'EN_CAMARA',
  'EN_CAMION',
  'DESPACHADO',
  'ENTREGADO',
  'RESERVADO',
];

// espacioFisico casi siempre viene vacío; la ubicación se arma con fila, columna y nivel.
export function describirPosicion(p: PosicionConBodega | null) {
  if (!p) return null;
  if (p.espacioFisico) return p.espacioFisico;
  if (p.bodega?.tipo === 'PATIO') return p.bodega.nombre;
  return `${p.fila}${p.columna} · Nivel ${p.nivel}`;
}

function esIngresoDetalleValido(item: Record<string, unknown>): boolean {
  if (typeof item.lote !== 'string') return false;
  if (typeof item.estilo !== 'string') return false;
  if (typeof item.envase !== 'string') return false;
  return typeof item.cantidad === 'number';
}

function leerIngresoDetalle(registro: { detalle: string | null }): IngresoDetalle | null {
  if (!registro.detalle) return null;
  try {
    const data: unknown = JSON.parse(registro.detalle);
    if (!data || typeof data !== 'object') return null;
    const item = data as Record<string, unknown>;
    return esIngresoDetalleValido(item) ? (item as IngresoDetalle) : null;
  } catch {
    return null;
  }
}

function leerEdicionDetalle(registro: { detalle: string | null }): EdicionDetalle | null {
  const base = leerIngresoDetalle(registro);
  if (!base) return null;
  const item = base as Record<string, unknown>;
  if (!Array.isArray(item.cambios) || typeof item.pallets !== 'number') return null;
  return item as EdicionDetalle;
}

const fechaLegible = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('-') : value);
const unidadEnvase = (detalle: { envase: string }) => (/barril/i.test(detalle.envase) ? 'barriles' : 'cajas');
const nombreUsuario = (usuario: { nombre: string; apellidoPaterno: string }) => `${usuario.nombre} ${usuario.apellidoPaterno}`;

function formatearCambio(cambio: Cambio) {
  if (cambio.campo === 'Fecha de envase') {
    return `${cambio.campo}: ${fechaLegible(cambio.antes)} → ${fechaLegible(cambio.despues)}`;
  }
  return `${cambio.campo}: ${cambio.antes} → ${cambio.despues}`;
}

function describirAlcanceEdicion(registro: AuditoriaConUsuario, detalle: EdicionDetalle) {
  if (detalle.alcance !== 'lote') return `pallet #${registro.idEntidad}`;
  const etiqueta = detalle.pallets === 1 ? 'pallet' : 'pallets';
  return `lote completo (${detalle.pallets} ${etiqueta})`;
}

function describirNotasEdicion(detalle: EdicionDetalle): string[] {
  const notas: string[] = [];
  if (detalle.nota) notas.push('Nota de calidad agregada');
  if (detalle.notasModificadas) {
    const etiqueta = detalle.notasModificadas === 1 ? 'nota de calidad editada' : 'notas de calidad editadas';
    notas.push(`${detalle.notasModificadas} ${etiqueta}`);
  }
  return notas;
}

function eventoEdicion(registro: AuditoriaConUsuario): EventoAuditoria[] {
  const detalle = leerEdicionDetalle(registro);
  if (!detalle) return [];
  const alcance = describirAlcanceEdicion(registro, detalle);
  const cambios = [...detalle.cambios.map(formatearCambio), ...describirNotasEdicion(detalle)];
  return [{
    id: `edicion-${registro.idLog}`,
    tipo: 'Edición',
    lote: detalle.lote,
    estilo: detalle.estilo,
    fechaHora: registro.fechaHora.toISOString(),
    descripcion: `Corrección de ${alcance} · ${cambios.join(' · ')}`,
    usuario: nombreUsuario(registro.usuario),
    cantidad: detalle.cantidad,
    unidad: unidadEnvase(detalle),
  }];
}

function eventoEliminacionOIngreso(registro: AuditoriaConUsuario): EventoAuditoria[] {
  const detalle = leerIngresoDetalle(registro);
  if (!detalle) return [];
  const base = {
    lote: detalle.lote,
    estilo: detalle.estilo,
    fechaHora: registro.fechaHora.toISOString(),
    usuario: nombreUsuario(registro.usuario),
    cantidad: detalle.cantidad,
    unidad: unidadEnvase(detalle),
  };
  if (registro.accion === 'ELIMINAR') {
    return [{
      ...base,
      id: `eliminacion-${registro.idLog}`,
      tipo: 'Eliminación',
      descripcion: `Pallet #${registro.idEntidad} eliminado de Patio · ${detalle.envase}`,
    }];
  }
  return [{
    ...base,
    id: `patio-ingreso-${registro.idLog}`,
    tipo: 'Ingreso',
    descripcion: `Ingreso registrado en Patio · pallet #${registro.idEntidad} · ${detalle.envase}`,
  }];
}

function auditoriaAEventos(registro: AuditoriaConUsuario): EventoAuditoria[] {
  if (registro.accion === 'EDITAR') return eventoEdicion(registro);
  return eventoEliminacionOIngreso(registro);
}

function clasificarTipoMovimiento(movimiento: MovimientoConDatos): TipoEventoMovimiento {
  if (movimiento.destino && movimiento.destino in TIPO_POR_DESTINO) {
    return TIPO_POR_DESTINO[movimiento.destino];
  }
  if (movimiento.destino) return 'Despacho';
  return movimiento.idPosicionOrigen === null ? 'Ingreso' : 'Movimiento';
}

function descripcionDestinoEspecial(ctx: DescripcionMovContext): string | null {
  const { movimiento, origen, destinoPosicion } = ctx;
  if (movimiento.destino === DESTINO_ELIMINACION_PATIO) {
    return `Pallet #${movimiento.idPallet} marcado como Eliminado en Patio`;
  }
  if (movimiento.destino === DESTINO_ARMADO_BODEGA_2) {
    return `Armado desde Bodega 2 hacia ${destinoPosicion ?? 'ubicación destino'}`;
  }
  if (movimiento.destino === DESTINO_DESARMADO_BODEGA_2) {
    return `Pallet #${movimiento.idPallet} desarmado desde ${origen} hacia Bodega 2`;
  }
  if (movimiento.destino === DESTINO_TRASPASO_PATIO) {
    return `Traspaso desde ${origen} hacia Patio`;
  }
  return null;
}

function construirDescripcionMovimiento(ctx: DescripcionMovContext): string {
  const especial = descripcionDestinoEspecial(ctx);
  if (especial) return especial;
  if (ctx.tipo === 'Ingreso') return `Ingreso registrado en ${ctx.destino}`;
  if (ctx.tipo === 'Despacho') return `Despacho hacia ${ctx.destino}`;
  return `Movimiento desde ${ctx.origen} hacia ${ctx.destino}`;
}

function movimientoAEvento(movimiento: MovimientoConDatos) {
  const tipo = clasificarTipoMovimiento(movimiento);
  const origen = describirPosicion(movimiento.posicionOrigen) ?? 'Sin origen';
  const destinoPosicion = describirPosicion(movimiento.posicionDestino);
  const destino = movimiento.destino ?? destinoPosicion ?? 'Sin destino';
  return {
    id: String(movimiento.idMovimiento),
    tipo,
    lote: movimiento.pallet.lote.codigoLote,
    estilo: movimiento.pallet.lote.tipoCerveza.nombreCerveza,
    fechaHora: movimiento.fechaMovimiento.toISOString(),
    descripcion: construirDescripcionMovimiento({ movimiento, tipo, origen, destino, destinoPosicion }),
    usuario: nombreUsuario(movimiento.usuario),
    cantidad: movimiento.cantidad,
  };
}

function coincideBajaMovimiento(movimiento: MovimientoConDatos, registro: AuditoriaConUsuario) {
  if (movimiento.destino !== DESTINO_ELIMINACION_PATIO) return false;
  if (movimiento.idPallet !== registro.idEntidad) return false;
  return Math.abs(movimiento.fechaMovimiento.getTime() - registro.fechaHora.getTime()) < 1000;
}

function esBajaDuplicada(registro: AuditoriaConUsuario, movimientos: MovimientoConDatos[]) {
  if (registro.accion !== 'ELIMINAR') return false;
  return movimientos.some(m => coincideBajaMovimiento(m, registro));
}

function eventosAuditoria(registros: AuditoriaConUsuario[], movimientos: MovimientoConDatos[]) {
  return registros.flatMap(registro => {
    // La misma baja tiene auditoría y movimiento: en ambos historiales se muestra una vez.
    if (esBajaDuplicada(registro, movimientos)) return [];
    return auditoriaAEventos(registro);
  });
}

export async function listActividad(db: PrismaClient = prisma) {
  const [movimientos, auditorias] = await Promise.all([
    db.movimiento.findMany({
      include: INCLUDE_MOVIMIENTO,
      orderBy: { fechaMovimiento: 'desc' },
      take: 100,
    }),
    db.auditoria.findMany({
      where: { entidad: 'pallet', accion: { in: ACCIONES_REGISTRO } },
      include: INCLUDE_AUDITORIA,
      orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
      take: 100,
    }),
  ]);

  return [...movimientos.map(movimientoAEvento), ...eventosAuditoria(auditorias, movimientos)]
    .sort((a, b) => b.fechaHora.localeCompare(a.fechaHora))
    .slice(0, 100);
}

export async function getTrazabilidadPallet(idPallet: number, db: PrismaClient = prisma) {
  const pallet = await db.pallet.findUnique({ where: { idPallet }, select: { idLote: true } });
  if (!pallet) return null;

  const [movimientos, auditorias, palletsLote] = await Promise.all([
    db.movimiento.findMany({ where: { idPallet }, include: INCLUDE_MOVIMIENTO, orderBy: { fechaMovimiento: 'desc' } }),
    db.auditoria.findMany({
      where: { entidad: 'pallet', idEntidad: idPallet, accion: { in: ACCIONES_REGISTRO } },
      include: INCLUDE_AUDITORIA,
      orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
    }),
    db.pallet.findMany({
      where: { idLote: pallet.idLote, estado: { in: ESTADOS_VISIBLES_LOTE } },
      include: { posicionActual: { include: { posicion: { include: { bodega: true } } } } },
      orderBy: { idPallet: 'asc' },
    }),
  ]);

  const historial = [...movimientos.map(movimientoAEvento), ...eventosAuditoria(auditorias, movimientos)]
    .sort((a, b) => b.fechaHora.localeCompare(a.fechaHora));

  const pallets = palletsLote
    .filter(p => !['ELIMINADO', 'DESARMADO'].includes(p.estado as string))
    .map(p => ({
      id: String(p.idPallet),
      estado: mapEstadoToFrontend(p.estado),
      cantidad: p.posicionActual?.cantidad ?? p.cantidadProductos,
      posicion: describirPosicion(p.posicionActual?.posicion ?? null),
    }));

  return { movimientos: historial, palletsLote: pallets };
}

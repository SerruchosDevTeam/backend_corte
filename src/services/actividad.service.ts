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

// Prisma calcula el tipo exacto de una fila con esos include:
type MovimientoConDatos = Prisma.MovimientoGetPayload<{ include: typeof INCLUDE_MOVIMIENTO }>;
type AuditoriaConUsuario = Prisma.AuditoriaGetPayload<{ include: typeof INCLUDE_AUDITORIA }>;

// espacioFisico casi siempre viene vacío; la ubicación se arma con fila, columna y nivel.
type PosicionConBodega = { espacioFisico: string | null; fila: string; columna: string; nivel: number; bodega?: { nombre: string; tipo: string } };
export function describirPosicion(p: PosicionConBodega | null) {
  if (!p) return null;
  if (p.espacioFisico) return p.espacioFisico;
  if (p.bodega?.tipo === 'PATIO') return p.bodega.nombre;
  return `${p.fila}${p.columna} · Nivel ${p.nivel}`;
}


type IngresoDetalle = { lote: string; estilo: string; envase: string; cantidad: number };
type Cambio = { campo: string; antes: string; despues: string };
type EventoAuditoria = {
  id: string; tipo: 'Ingreso' | 'Edición' | 'Eliminación'; lote: string; estilo: string; fechaHora: string;
  descripcion: string; usuario: string; cantidad: number; unidad: string;
};
type EdicionDetalle = IngresoDetalle & { alcance: 'pallet' | 'lote'; pallets: number; cambios: Cambio[]; nota: boolean; notasModificadas?: number };

// Acciones de auditoría que se muestran en el Registro. Las demás (por ejemplo
// FECHA_ENVASADO o PRESERVAR_NOTA) guardan datos de apoyo y no son eventos para el usuario.
const ACCIONES_REGISTRO = ['INGRESO_PATIO', 'EDITAR', 'ELIMINAR'];

function leerIngresoDetalle(value: string | null): IngresoDetalle | null {
  if (!value) return null;
  try {
    const data: unknown = JSON.parse(value);
    if (!data || typeof data !== 'object') return null;
    const item = data as Record<string, unknown>;
    if (typeof item.lote !== 'string' || typeof item.estilo !== 'string' ||
        typeof item.envase !== 'string' || typeof item.cantidad !== 'number') return null;
    return item as IngresoDetalle;
  } catch {
    return null;
  }
}

function leerEdicionDetalle(value: string | null): EdicionDetalle | null {
  const base = leerIngresoDetalle(value);
  if (!base) return null;
  const item = base as Record<string, unknown>;
  if (!Array.isArray(item.cambios) || typeof item.pallets !== 'number') return null;
  return item as EdicionDetalle;
}

const fechaLegible = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('-') : value;
const unidad = (envase: string) => /barril/i.test(envase) ? 'barriles' : 'cajas';

function auditoriaAEventos(registro: AuditoriaConUsuario): EventoAuditoria[] {
  const usuario = `${registro.usuario.nombre} ${registro.usuario.apellidoPaterno}`;
  const fechaHora = registro.fechaHora.toISOString();
  if (registro.accion === 'EDITAR') {
    const detalle = leerEdicionDetalle(registro.detalle);
    if (!detalle) return [];
    const alcance = detalle.alcance === 'lote' ? `lote completo (${detalle.pallets} ${detalle.pallets === 1 ? 'pallet' : 'pallets'})` : `pallet #${registro.idEntidad}`;
    const cambios = detalle.cambios.map(c => c.campo === 'Fecha de envase'
      ? `${c.campo}: ${fechaLegible(c.antes)} → ${fechaLegible(c.despues)}`
      : `${c.campo}: ${c.antes} → ${c.despues}`);
    if (detalle.nota) cambios.push('Nota de calidad agregada');
    if (detalle.notasModificadas) cambios.push(`${detalle.notasModificadas} ${detalle.notasModificadas === 1 ? 'nota de calidad editada' : 'notas de calidad editadas'}`);
    return [{
      id: `edicion-${registro.idLog}`, tipo: 'Edición', lote: detalle.lote, estilo: detalle.estilo, fechaHora,
      descripcion: `Corrección de ${alcance} · ${cambios.join(' · ')}`,
      usuario, cantidad: detalle.cantidad, unidad: unidad(detalle.envase),
    }];
  }
  const detalle = leerIngresoDetalle(registro.detalle);
  if (!detalle) return [];
  if (registro.accion === 'ELIMINAR') return [{
    id: `eliminacion-${registro.idLog}`, tipo: 'Eliminación', lote: detalle.lote, estilo: detalle.estilo, fechaHora,
    descripcion: `Pallet #${registro.idEntidad} eliminado de Patio · ${detalle.envase}`,
    usuario, cantidad: detalle.cantidad, unidad: unidad(detalle.envase),
  }];
  return [{
    id: `patio-ingreso-${registro.idLog}`,
    tipo: 'Ingreso' as const,
    lote: detalle.lote,
    estilo: detalle.estilo,
    fechaHora,
    descripcion: `Ingreso registrado en Patio · pallet #${registro.idEntidad} · ${detalle.envase}`,
    usuario,
    cantidad: detalle.cantidad,
    unidad: unidad(detalle.envase),
  }];
}
function movimientoAEvento(movimiento: MovimientoConDatos) {
  let tipo: 'Ingreso' | 'Despacho' | 'Movimiento' | 'Eliminación';

  if (movimiento.destino === DESTINO_ELIMINACION_PATIO) {
    tipo = 'Eliminación';
  } else if (movimiento.destino === DESTINO_ARMADO_BODEGA_2) {
    tipo = 'Ingreso';
  } else if (movimiento.destino === DESTINO_TRASPASO_PATIO || movimiento.destino === DESTINO_DESARMADO_BODEGA_2) {
    tipo = 'Movimiento';
  } else if (movimiento.destino) {
    tipo = 'Despacho';
  } else if (movimiento.idPosicionOrigen === null) {
    tipo = 'Ingreso';
  } else {
    tipo = 'Movimiento';
  }

  const origen =
    describirPosicion(movimiento.posicionOrigen) ?? 'Sin origen';

  const destinoPosicion = describirPosicion(movimiento.posicionDestino);
  const destino =
    movimiento.destino ??
    destinoPosicion ??
    'Sin destino';

  const descripcion =
    tipo === 'Eliminación'
      ? `Pallet #${movimiento.idPallet} marcado como Eliminado en Patio`
      : movimiento.destino === DESTINO_ARMADO_BODEGA_2
        ? `Armado desde Bodega 2 hacia ${destinoPosicion ?? 'ubicación destino'}`
        : movimiento.destino === DESTINO_DESARMADO_BODEGA_2
          ? `Pallet #${movimiento.idPallet} desarmado desde ${origen} hacia Bodega 2`
          : movimiento.destino === DESTINO_TRASPASO_PATIO
            ? `Traspaso desde ${origen} hacia Patio`
            : tipo === 'Ingreso'
              ? `Ingreso registrado en ${destino}`
              : tipo === 'Despacho'
                ? `Despacho hacia ${destino}`
                : `Movimiento desde ${origen} hacia ${destino}`;

  return {
    id: String(movimiento.idMovimiento),
    tipo,
    lote: movimiento.pallet.lote.codigoLote,
    estilo:
      movimiento.pallet.lote.tipoCerveza.nombreCerveza,
    fechaHora: movimiento.fechaMovimiento.toISOString(),
    descripcion,
    usuario: `${movimiento.usuario.nombre} ${movimiento.usuario.apellidoPaterno}`,
    cantidad: movimiento.cantidad,
  };
}
function eventosAuditoria(registros: AuditoriaConUsuario[], movimientos: MovimientoConDatos[]) {
  return registros.flatMap(registro => {
    // La misma baja tiene auditoría y movimiento: en ambos historiales se muestra una vez.
    if (registro.accion === 'ELIMINAR' && movimientos.some(m =>
      m.destino === DESTINO_ELIMINACION_PATIO && m.idPallet === registro.idEntidad &&
      Math.abs(m.fechaMovimiento.getTime() - registro.fechaHora.getTime()) < 1000)) return [];
    return auditoriaAEventos(registro);
  });
}
export async function listActividad(db: PrismaClient = prisma) {
  const [movimientos, auditorias] = await Promise.all([db.movimiento.findMany({
  include: INCLUDE_MOVIMIENTO,
    orderBy: {
      fechaMovimiento: 'desc',
    },
    take: 100,
  }), db.auditoria.findMany({
    where: { entidad: 'pallet', accion: { in: ACCIONES_REGISTRO } },
    include: INCLUDE_AUDITORIA,
    orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
    take: 100,
  })]);

  const actividad = movimientos.map(movimientoAEvento);
  const eventos = eventosAuditoria(auditorias, movimientos);

  return [...actividad, ...eventos]
    .sort((a, b) => b.fechaHora.localeCompare(a.fechaHora))
    .slice(0, 100);
}
// Solo pallets activos y despachados; excluye ELIMINADO aunque el enum llegue luego con HU-09.
const ESTADOS_VISIBLES_LOTE: ('PATIO' | 'EN_CAMARA' | 'EN_CAMION' | 'DESPACHADO' | 'ENTREGADO' | 'RESERVADO')[] = [
  'PATIO',
  'EN_CAMARA',
  'EN_CAMION',
  'DESPACHADO',
  'ENTREGADO',
  'RESERVADO',
];

export async function getTrazabilidadPallet(idPallet: number, db: PrismaClient = prisma) {
  const pallet = await db.pallet.findUnique({ where: { idPallet }, select: { idLote: true } });
  if (!pallet) return null;               // el controlador lo convierte en 404

  // Las tres consultas son independientes: Promise.all las corre a la vez.
   const [movimientos, auditorias, palletsLote] = await Promise.all([
     db.movimiento.findMany({ where: { idPallet }, include: INCLUDE_MOVIMIENTO, orderBy: { fechaMovimiento: 'desc' } }),
     db.auditoria.findMany({
       where: { entidad: 'pallet', idEntidad: idPallet, accion: { in: ACCIONES_REGISTRO } },
       include: INCLUDE_AUDITORIA, orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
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

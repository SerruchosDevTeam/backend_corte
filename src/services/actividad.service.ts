import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { DESTINO_ELIMINACION_PATIO } from '../lib/movimientos';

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

export async function listActividad(db: PrismaClient = prisma) {
  const [movimientos, auditorias] = await Promise.all([db.movimiento.findMany({
    include: {
      usuario: {
        select: {
          nombre: true,
          apellidoPaterno: true,
        },
      },
      pallet: {
        include: {
          lote: {
            include: {
              tipoCerveza: true,
            },
          },
        },
      },
      posicionOrigen: true,
      posicionDestino: true,
    },
    orderBy: {
      fechaMovimiento: 'desc',
    },
    take: 100,
  }), db.auditoria.findMany({
    where: { entidad: 'pallet', accion: { in: ACCIONES_REGISTRO } },
    include: { usuario: { select: { nombre: true, apellidoPaterno: true } } },
    orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
    take: 100,
  })]);

  const actividad = movimientos.map((movimiento) => {
    let tipo: 'Ingreso' | 'Despacho' | 'Movimiento' | 'Eliminación';

    if (movimiento.destino === DESTINO_ELIMINACION_PATIO) {
      tipo = 'Eliminación';
    } else if (movimiento.destino) {
      tipo = 'Despacho';
    } else if (movimiento.idPosicionOrigen === null) {
      tipo = 'Ingreso';
    } else {
      tipo = 'Movimiento';
    }

    const origen =
      movimiento.posicionOrigen?.espacioFisico ?? 'Sin origen';

    const destino =
      movimiento.destino ??
      movimiento.posicionDestino?.espacioFisico ??
      'Sin destino';

    return {
      id: String(movimiento.idMovimiento),
      tipo,
      lote: movimiento.pallet.lote.codigoLote,
      estilo:
        movimiento.pallet.lote.tipoCerveza.nombreCerveza,
      fechaHora: movimiento.fechaMovimiento.toISOString(),
      descripcion:
        tipo === 'Eliminación'
          ? `Pallet #${movimiento.idPallet} marcado como Eliminado en Patio`
          : tipo === 'Ingreso'
          ? `Ingreso registrado en ${destino}`
          : tipo === 'Despacho'
            ? `Despacho hacia ${destino}`
            : `Movimiento desde ${origen} hacia ${destino}`,
      usuario: `${movimiento.usuario.nombre} ${movimiento.usuario.apellidoPaterno}`,
      cantidad: movimiento.cantidad,
    };
  });

  const eventos = auditorias.flatMap((registro): EventoAuditoria[] => {
    // La auditoría se conserva, pero la misma baja se muestra una sola vez.
    if (registro.accion === 'ELIMINAR' && movimientos.some(m =>
      m.destino === DESTINO_ELIMINACION_PATIO && m.idPallet === registro.idEntidad &&
      Math.abs(m.fechaMovimiento.getTime() - registro.fechaHora.getTime()) < 1000)) return [];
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
  });

  return [...actividad, ...eventos]
    .sort((a, b) => b.fechaHora.localeCompare(a.fechaHora))
    .slice(0, 100);
}

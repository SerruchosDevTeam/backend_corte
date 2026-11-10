import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';

type IngresoDetalle = { lote: string; estilo: string; envase: string; cantidad: number };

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

export async function listActividad(db: PrismaClient = prisma) {
  const [movimientos, ingresosPatio] = await Promise.all([db.movimiento.findMany({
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
    where: { entidad: 'pallet', accion: 'INGRESO_PATIO' },
    include: { usuario: { select: { nombre: true, apellidoPaterno: true } } },
    orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
    take: 100,
  })]);

  const actividad = movimientos.map((movimiento) => {
    let tipo: 'Ingreso' | 'Despacho' | 'Movimiento' | 'Eliminación';

    if (movimiento.destino === 'Eliminado en Patio') {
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
        tipo === 'Ingreso'
          ? `Ingreso registrado en ${destino}`
          : tipo === 'Eliminación'
            ? `Pallet #${movimiento.idPallet} eliminado del inventario de Patio; registro conservado`
          : tipo === 'Despacho'
            ? `Despacho hacia ${destino}`
            : `Movimiento desde ${origen} hacia ${destino}`,
      usuario: `${movimiento.usuario.nombre} ${movimiento.usuario.apellidoPaterno}`,
      cantidad: movimiento.cantidad,
    };
  });

  const ingresos = ingresosPatio.flatMap(ingreso => {
    const detalle = leerIngresoDetalle(ingreso.detalle);
    if (!detalle) return [];
    return [{
      id: `patio-ingreso-${ingreso.idLog}`,
      tipo: 'Ingreso' as const,
      lote: detalle.lote,
      estilo: detalle.estilo,
      fechaHora: ingreso.fechaHora.toISOString(),
      descripcion: `Ingreso registrado en Patio · pallet #${ingreso.idEntidad} · ${detalle.envase}`,
      usuario: `${ingreso.usuario.nombre} ${ingreso.usuario.apellidoPaterno}`,
      cantidad: detalle.cantidad,
      unidad: /barril/i.test(detalle.envase) ? 'barriles' : 'cajas',
    }];
  });

  return [...actividad, ...ingresos]
    .sort((a, b) => b.fechaHora.localeCompare(a.fechaHora))
    .slice(0, 100);
}

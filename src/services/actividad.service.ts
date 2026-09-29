import { prisma } from '../lib/prisma';

export async function listActividad() {
  const movimientos = await prisma.movimiento.findMany({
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
  });

  const actividad = movimientos.map((movimiento) => {
    let tipo: 'Ingreso' | 'Despacho' | 'Movimiento';

    if (movimiento.destino) {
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
          : tipo === 'Despacho'
            ? `Despacho hacia ${destino}`
            : `Movimiento desde ${origen} hacia ${destino}`,
      usuario: `${movimiento.usuario.nombre} ${movimiento.usuario.apellidoPaterno}`,
      cantidad: movimiento.cantidad,
    };
  });

  return actividad;
}

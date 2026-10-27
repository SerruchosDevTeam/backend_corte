import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEstadoToFrontend, mapEnvaseToFrontend, mapEstiloToFrontend, mapFilaToRow, mapColumnaToCol } from '../lib/mappers';
import { fechasEnvasado } from './pallet-fecha.service';

interface FrontendPallet {
  id: string;
  lote: string;
  estilo: string;
  fechaEnvasado: string;
  fechaIngreso: string;
  fechaVencimiento: string;
  posicion: { row: number; col: number; nivel: number };
  estado: string;
  cantidad: number;
  envase: string;
  notasCalidad?: string[];
}

interface GridInfo {
  rows: number;
  cols: number;
}

interface WarehouseGridResponse {
  warehouse: {
    id: number;
    nombre: string;
    tipo: string;
    capacidad: number;
  };
  grid: GridInfo;
  pallets: FrontendPallet[];
  stats: {
    totalPallets: number;
    capacidad: number;
    ocupacion: number;
  };
}

export async function getWarehouseGrid(rawId: string): Promise<WarehouseGridResponse> {
  let warehouseId = parseInt(rawId, 10);

  if (rawId === 'main') {
    const bodegaPrincipal = await prisma.bodega.findFirst({
      where: { tipo: 'CAMARA_FRIO_1' },
    });
    if (!bodegaPrincipal) {
      throw new ServiceError('Cámara principal no encontrada', 404);
    }
    warehouseId = bodegaPrincipal.idBodega;
  }

  if (isNaN(warehouseId) || warehouseId <= 0) {
    throw new ServiceError('ID de bodega inválido', 400);
  }

  // 1. Obtener la bodega
  const bodega = await prisma.bodega.findUnique({
    where: { idBodega: warehouseId },
  });

  if (!bodega) {
    throw new ServiceError('Bodega no encontrada', 404);
  }

  // 2. Obtener todos los pallets con posición en esta bodega
  //    Hacemos el query a través de PalletPosicion → Posicion (filtrada por bodega)
  const palletPosiciones = await prisma.palletPosicion.findMany({
    where: {
      posicion: {
        idBodega: warehouseId,
      },
      ...(bodega.tipo === 'CAMARA_FRIO_1' ? { pallet: { estado: 'EN_CAMARA' as const } } : {}),
    },
    include: {
      pallet: {
        include: {
          lote: {
            include: {
              tipoCerveza: true,
            },
          },
          tipoEnvase: true,
          notasCalidad: {
            select: {
              contenido: true,
            },
            orderBy: {
              fecha: 'desc',
            },
          },
        },
      },
      posicion: true,
    },
  });

  // 3. Transformar al formato del frontend
  const fechas = await fechasEnvasado(prisma, palletPosiciones.map(pp => pp.pallet));
  const pallets: FrontendPallet[] = palletPosiciones.map((pp) => {
    const { pallet, posicion } = pp;
    const notas = pallet.notasCalidad.map((n) => n.contenido);

    return {
      id: pallet.idPallet.toString(),
      lote: pallet.lote.codigoLote,
      estilo: mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza),
      fechaEnvasado: new Date(`${fechas.get(pallet.idPallet)!}T00:00:00Z`).toISOString(),
      fechaIngreso: pallet.fechaIngreso.toISOString(),
      fechaVencimiento: pallet.fechaVencimiento.toISOString(),
      posicion: {
        row: mapFilaToRow(posicion.fila),
        col: mapColumnaToCol(posicion.columna),
        nivel: posicion.nivel,
      },
      estado: mapEstadoToFrontend(pallet.estado),
      cantidad: pallet.cantidadProductos,
      envase: mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase),
      ...(notas.length > 0 ? { notasCalidad: notas } : {}),
    };
  });

  // 4. Calcular estadísticas
  const palletsEnCamara = pallets.filter((p) => p.estado === 'En Cámara');
  const capacidad = Number(bodega.capacidad);

  const response: WarehouseGridResponse = {
    warehouse: {
      id: bodega.idBodega,
      nombre: bodega.nombre,
      tipo: bodega.tipo,
      capacidad,
    },
    grid: {
      rows: 4,
      cols: 6,
    },
    pallets,
    stats: {
      totalPallets: palletsEnCamara.length,
      capacidad,
      ocupacion: capacidad > 0 ? +(palletsEnCamara.length / capacidad).toFixed(2) : 0,
    },
  };

  return response;
}

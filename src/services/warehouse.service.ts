import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEstadoToFrontend, mapEnvaseToFrontend, mapEstiloToFrontend, mapFilaToRow, mapColumnaToCol } from '../lib/mappers';

interface FrontendPallet {
  id: string;
  lote: string;
  estilo: string;
  fechaEnvasado: string;
  fechaVencimiento: string;
  posicion: { row: number; col: number; nivel: number };
  estado: string;
  cantidad: number;
  envase: string;
  notasCalidad?: string[];
  /** Pallets del patio: llegada exacta y plazo fuera de frío del estilo (RN-007). */
  ingresoPatio?: string;
  horasMaxFueraDeFrio?: number;
  /** Superó su plazo fuera de frío antes de entrar a la cámara (RN-029). */
  excedioFueraDeFrio?: boolean;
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
          alertas: { where: { tipoAlerta: 'FUERA_DE_FRIO' }, select: { idAlerta: true } },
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
  const pallets: FrontendPallet[] = palletPosiciones.map((pp) => {
    const { pallet, posicion } = pp;
    const notas = pallet.notasCalidad.map((n) => n.contenido);

    return {
      id: pallet.idPallet.toString(),
      lote: pallet.lote.codigoLote,
      estilo: mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza),
      fechaEnvasado: pallet.lote.fechaProducida.toISOString(),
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
      ...(pallet.alertas.length > 0 ? { excedioFueraDeFrio: true } : {}),
    };
  });

  // La vista principal también trae los pallets del patio, que esperan entrar a la cámara (DPO-005).
  if (rawId === 'main') pallets.push(...await palletsEnPatio());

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

async function palletsEnPatio(): Promise<FrontendPallet[]> {
  const enPatio = await prisma.palletPosicion.findMany({
    where: { pallet: { estado: 'PATIO' }, posicion: { bodega: { tipo: 'PATIO' } } },
    include: { pallet: { include: { lote: { include: { tipoCerveza: true } }, tipoEnvase: true, notasCalidad: { select: { contenido: true }, orderBy: { fecha: 'desc' } } } } },
    orderBy: { fechaIngreso: 'asc' },
  });
  return enPatio.map(({ pallet, fechaIngreso }) => ({
    id: pallet.idPallet.toString(),
    lote: pallet.lote.codigoLote,
    estilo: mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza),
    fechaEnvasado: pallet.lote.fechaProducida.toISOString(),
    fechaVencimiento: pallet.fechaVencimiento.toISOString(),
    // Fuera de la grilla de la cámara.
    posicion: { row: -1, col: -1, nivel: 0 },
    estado: mapEstadoToFrontend(pallet.estado),
    cantidad: pallet.cantidadProductos,
    envase: mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase),
    ingresoPatio: fechaIngreso.toISOString(),
    horasMaxFueraDeFrio: pallet.lote.tipoCerveza.horasMaxFueraACamara,
    ...(pallet.notasCalidad.length > 0 ? { notasCalidad: pallet.notasCalidad.map(n => n.contenido) } : {}),
  }));
}

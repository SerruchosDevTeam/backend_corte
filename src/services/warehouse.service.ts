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
  /** Nombre real del envase (p. ej. «Barril Euro»); `envase` agrupa Euro y Slim como «Barril». */
  envaseNombre: string;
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
    enTransito: number;
  };
}

async function resolveWarehouseId(rawId: string): Promise<number> {
  if (rawId === 'main') {
    const bodegaPrincipal = await prisma.bodega.findFirst({
      where: { tipo: 'CAMARA_FRIO_1' },
    });
    if (!bodegaPrincipal) {
      throw new ServiceError('Cámara principal no encontrada', 404);
    }
    return bodegaPrincipal.idBodega;
  }

  const warehouseId = parseInt(rawId, 10);
  if (isNaN(warehouseId) || warehouseId <= 0) {
    throw new ServiceError('ID de bodega inválido', 400);
  }
  return warehouseId;
}

interface PalletPosicionWithRelations {
  pallet: {
    idPallet: number;
    fechaIngreso: Date;
    fechaVencimiento: Date;
    estado: Parameters<typeof mapEstadoToFrontend>[0];
    cantidadProductos: number;
    lote: { codigoLote: string; tipoCerveza: { nombreCerveza: string } };
    tipoEnvase: { nombreEnvase: string };
  };
  posicion: { fila: string; columna: string; nivel: number };
}

function mapPalletToFrontend(pp: PalletPosicionWithRelations, fechas: Map<number, string>): FrontendPallet {
  const { pallet, posicion } = pp;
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
    envaseNombre: pallet.tipoEnvase.nombreEnvase,
  };
}

export async function getWarehouseGrid(rawId: string): Promise<WarehouseGridResponse> {
  const warehouseId = await resolveWarehouseId(rawId);
  const bodega = await prisma.bodega.findUnique({ where: { idBodega: warehouseId } });
  if (!bodega) {
    throw new ServiceError('Bodega no encontrada', 404);
  }

  const [palletPosiciones, enTransito] = await Promise.all([
    prisma.palletPosicion.findMany({
      where: {
        posicion: { idBodega: warehouseId },
        ...(bodega.tipo === 'CAMARA_FRIO_1' ? { pallet: { estado: 'EN_CAMARA' as const } } : {}),
      },
      include: {
        pallet: {
          include: {
            lote: { include: { tipoCerveza: true } },
            tipoEnvase: true,
          },
        },
        posicion: true,
      },
    }),
    prisma.pallet.count({ where: { estado: 'EN_CAMION' } }),
  ]);

  const fechas = await fechasEnvasado(prisma, palletPosiciones.map(pp => pp.pallet));
  const pallets = palletPosiciones.map(pp => mapPalletToFrontend(pp, fechas));
  const palletsEnCamara = pallets.filter(p => p.estado === 'En Cámara');
  const capacidad = Number(bodega.capacidad);

  return {
    warehouse: {
      id: bodega.idBodega,
      nombre: bodega.nombre,
      tipo: bodega.tipo,
      capacidad,
    },
    grid: { rows: 4, cols: 6 },
    pallets,
    stats: {
      totalPallets: palletsEnCamara.length,
      capacidad,
      ocupacion: capacidad > 0 ? +(palletsEnCamara.length / capacidad).toFixed(2) : 0,
      enTransito,
    },
  };
}

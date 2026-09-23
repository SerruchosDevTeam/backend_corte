// src/controllers/warehouse.controller.ts
// Lógica de negocio para los endpoints de Bodega.

import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { sendSuccess, sendError } from '../lib/apiResponse';
import {
  mapEstadoToFrontend,
  mapEnvaseToFrontend,
  mapEstiloToFrontend,
  mapFilaToRow,
  mapColumnaToCol,
} from '../lib/mappers';

// ── Interfaces de respuesta (formato que el frontend espera) ─────────────────

interface FrontendPallet {
  id: string;
  lote: string;
  estilo: string;
  fechaEnvasado: string;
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

// ── Controller ───────────────────────────────────────────────────────────────

/**
 * GET /api/warehouses/:id/grid
 *
 * Devuelve la grilla de una bodega con todos sus pallets posicionados,
 * en el formato que el frontend del gemelo digital espera.
 */
export const getWarehouseGrid = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    let warehouseId = parseInt(rawId, 10);

    if (rawId === 'main') {
      const bodegaPrincipal = await prisma.bodega.findFirst({
        where: { tipo: 'CAMARA_FRIO_1' },
      });
      if (!bodegaPrincipal) {
        sendError(res, 'Cámara principal no encontrada', 404);
        return;
      }
      warehouseId = bodegaPrincipal.idBodega;
    }

    if (isNaN(warehouseId) || warehouseId <= 0) {
      sendError(res, 'ID de bodega inválido', 400);
      return;
    }

    // 1. Obtener la bodega
    const bodega = await prisma.bodega.findUnique({
      where: { idBodega: warehouseId },
    });

    if (!bodega) {
      sendError(res, 'Bodega no encontrada', 404);
      return;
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

    sendSuccess(res, response);
  } catch (error) {
    console.error('Error fetching warehouse grid:', error);
    sendError(res, 'Error al obtener la grilla de la bodega', 500);
  }
};

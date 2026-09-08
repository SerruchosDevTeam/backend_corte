// src/controllers/pallets.controller.ts
// Lógica de negocio para el recurso Pallet.
// Replica el comportamiento del mock-store del frontend.

import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { palletToFront, fromFrontEstilo, fromFrontEnvase, fromFrontEstado } from '../lib/mappers';
import { TipoActividad } from '@prisma/client';

const USUARIO_ACTUAL = 'Yanet C.';

// ── Helper: registra actividad automáticamente ───────────────────────────────
async function registrarActividad(data: {
  tipo: TipoActividad;
  lote: string;
  estilo: string;
  descripcion: string;
  cantidad?: number;
}) {
  await prisma.activityEntry.create({
    data: {
      tipo:        data.tipo,
      lote:        data.lote,
      estilo:      data.estilo,
      descripcion: data.descripcion,
      cantidad:    data.cantidad ?? null,
      usuario:     USUARIO_ACTUAL,
      fechaHora:   new Date(),
    },
  });
}

// ── GET /pallets ─────────────────────────────────────────────────────────────
export async function listPallets(_req: Request, res: Response) {
  try {
    const pallets = await prisma.pallet.findMany({
      include: { notasCalidad: true },
      orderBy: { createdAt: 'asc' },
    });
    res.json(pallets.map(palletToFront));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener pallets' });
  }
}

// ── POST /pallets ─────────────────────────────────────────────────────────────
export async function createPallet(req: Request, res: Response) {
  try {
    const body = req.body;
    const { posicion, notasCalidad, ...rest } = body;

    const pallet = await prisma.pallet.create({
      data: {
        lote:          rest.lote,
        estilo:        fromFrontEstilo(rest.estilo),
        envase:        fromFrontEnvase(rest.envase),
        fechaEnvasado: new Date(rest.fechaEnvasado),
        posicionRow:   posicion.row,
        posicionCol:   posicion.col,
        posicionNivel: posicion.nivel ?? 1,
        estado:        fromFrontEstado(rest.estado ?? 'En Cámara'),
        cantidad:      rest.cantidad,
        notasCalidad:  notasCalidad?.length
          ? { create: (notasCalidad as string[]).map((texto) => ({ texto })) }
          : undefined,
      },
      include: { notasCalidad: true },
    });

    await registrarActividad({
      tipo:        'Ingreso',
      lote:        rest.lote,
      estilo:      rest.estilo,
      descripcion: `Ingreso a Fila ${posicion.row + 1}, Col ${posicion.col + 1}. ${rest.cantidad} cajas.${notasCalidad?.length ? ' Nota: ' + notasCalidad[0] : ''}`,
      cantidad:    rest.cantidad,
    });

    res.status(201).json(palletToFront(pallet));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al crear pallet' });
  }
}

// ── PATCH /pallets/:id ────────────────────────────────────────────────────────
export async function updatePallet(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const { posicion, nota } = req.body as { posicion?: { row: number; col: number; nivel?: number }; nota?: string };

    const existing = await prisma.pallet.findUnique({ where: { id }, include: { notasCalidad: true } });
    if (!existing) {
      return res.status(404).json({ error: 'Pallet no encontrado' });
    }

    const notaTrim = nota?.trim() ?? '';
    const seMovio = posicion &&
      (existing.posicionRow !== posicion.row ||
       existing.posicionCol !== posicion.col ||
       existing.posicionNivel !== (posicion.nivel ?? 1));

    const updated = await prisma.pallet.update({
      where: { id },
      data: {
        posicionRow:   posicion?.row   ?? existing.posicionRow,
        posicionCol:   posicion?.col   ?? existing.posicionCol,
        posicionNivel: posicion?.nivel ?? existing.posicionNivel,
        ...(notaTrim ? {
          notasCalidad: { create: { texto: notaTrim } },
        } : {}),
      },
      include: { notasCalidad: true },
    });

    if (notaTrim) {
      await registrarActividad({
        tipo:        'Nota',
        lote:        existing.lote,
        estilo:      existing.estilo,
        descripcion: notaTrim,
      });
    }

    if (seMovio && posicion) {
      await registrarActividad({
        tipo:        'Movimiento',
        lote:        existing.lote,
        estilo:      existing.estilo,
        descripcion: `Movido de Fila ${existing.posicionRow + 1}-Col ${existing.posicionCol + 1} a Fila ${posicion.row + 1}-Col ${posicion.col + 1}.`,
      });
    }

    return res.json(palletToFront(updated));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error al actualizar pallet' });
  }
}

// ── POST /pallets/:id/despacho ────────────────────────────────────────────────
export async function despacharPallet(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const { destino } = req.body as { destino?: string };

    const existing = await prisma.pallet.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Pallet no encontrado' });
    }

    const updated = await prisma.pallet.update({
      where: { id },
      data: { estado: 'EnCamion' },
      include: { notasCalidad: true },
    });

    await registrarActividad({
      tipo:        'Despacho',
      lote:        existing.lote,
      estilo:      existing.estilo,
      descripcion: `Despacho desde Fila ${existing.posicionRow + 1}, Col ${existing.posicionCol + 1}. ${existing.cantidad} cajas.${destino ? ` Destino: ${destino}.` : ''}`,
      cantidad:    existing.cantidad,
    });

    return res.json(palletToFront(updated));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Error al despachar pallet' });
  }
}

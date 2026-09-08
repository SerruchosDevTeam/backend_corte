// src/controllers/actividad.controller.ts

import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { TipoActividad } from '@prisma/client';

// ── GET /actividad ─────────────────────────────────────────────────────────
export async function listActividad(_req: Request, res: Response) {
  try {
    const actividad = await prisma.activityEntry.findMany({
      orderBy: { fechaHora: 'desc' },
    });

    const result = actividad.map((a) => ({
      id:          a.id,
      tipo:        a.tipo,
      lote:        a.lote,
      estilo:      a.estilo,
      fechaHora:   a.fechaHora.toISOString(),
      descripcion: a.descripcion,
      usuario:     a.usuario,
      cantidad:    a.cantidad ?? undefined,
    }));

    res.json(result);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener actividad' });
  }
}

// ── POST /actividad ────────────────────────────────────────────────────────
export async function createActividad(req: Request, res: Response) {
  try {
    const { tipo, lote, estilo, descripcion, usuario, cantidad } = req.body;

    const entry = await prisma.activityEntry.create({
      data: {
        tipo:        tipo as TipoActividad,
        lote,
        estilo,
        descripcion,
        usuario:     usuario ?? 'Operario',
        cantidad:    cantidad ?? null,
        fechaHora:   new Date(),
      },
    });

    res.status(201).json({
      id:          entry.id,
      tipo:        entry.tipo,
      lote:        entry.lote,
      estilo:      entry.estilo,
      fechaHora:   entry.fechaHora.toISOString(),
      descripcion: entry.descripcion,
      usuario:     entry.usuario,
      cantidad:    entry.cantidad ?? undefined,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al crear actividad' });
  }
}

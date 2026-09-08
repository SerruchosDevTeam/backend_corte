// src/controllers/config.controller.ts
// GET /config  →  obtiene configuración FIFO (singleton id=1)
// PUT /config  →  actualiza configuración FIFO

import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';

// Serializamos Config a la forma que espera el frontend (ConfigFIFO)
function configToFront(c: {
  tempMin: number;
  tempMax: number;
  tempAlerta: number;
  alertasCritico: number;
  alertasPreventivo: number;
  limitesPorEstilo: unknown;
}) {
  return {
    temperatura: {
      min:    c.tempMin,
      max:    c.tempMax,
      alerta: c.tempAlerta,
    },
    limitesPorEstilo: c.limitesPorEstilo as Record<string, number>,
    alertas: {
      critico:    c.alertasCritico,
      preventivo: c.alertasPreventivo,
    },
  };
}

// ── GET /config ────────────────────────────────────────────────────────────
export async function getConfig(_req: Request, res: Response) {
  try {
    let config = await prisma.config.findFirst({ where: { id: 1 } });

    // Si no existe (primera vez sin seed), la creamos con valores por defecto
    if (!config) {
      config = await prisma.config.create({
        data: {
          tempMin:           1.0,
          tempMax:           4.0,
          tempAlerta:        5.0,
          alertasCritico:    6,
          alertasPreventivo: 12,
          limitesPorEstilo: { Lager: 24, IPA: 24, Ambar: 72, Stout: 72 },
        },
      });
    }

    res.json(configToFront(config));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener configuración' });
  }
}

// ── PUT /config ────────────────────────────────────────────────────────────
export async function updateConfig(req: Request, res: Response) {
  try {
    const body = req.body as {
      temperatura: { min: number; max: number; alerta: number };
      limitesPorEstilo: Record<string, number>;
      alertas: { critico: number; preventivo: number };
    };

    const config = await prisma.config.upsert({
      where: { id: 1 },
      create: {
        tempMin:           body.temperatura.min,
        tempMax:           body.temperatura.max,
        tempAlerta:        body.temperatura.alerta,
        alertasCritico:    body.alertas.critico,
        alertasPreventivo: body.alertas.preventivo,
        limitesPorEstilo:  body.limitesPorEstilo,
      },
      update: {
        tempMin:           body.temperatura.min,
        tempMax:           body.temperatura.max,
        tempAlerta:        body.temperatura.alerta,
        alertasCritico:    body.alertas.critico,
        alertasPreventivo: body.alertas.preventivo,
        limitesPorEstilo:  body.limitesPorEstilo,
      },
    });

    res.json(configToFront(config));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al actualizar configuración' });
  }
}

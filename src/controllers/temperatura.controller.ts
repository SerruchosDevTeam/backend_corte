// src/controllers/temperatura.controller.ts
// GET /temperatura  →  devuelve la temperatura actual del sensor de cámara.
//
// Estrategia: el valor se almacena en la tabla `temperatura` (singleton id=1).
// Al ser consultado, se aplica una deriva suave simulada (+/- 0.4°C) igual que
// en el mock del frontend, para que el indicador H1 cambie en tiempo real.
// Cuando el sistema real tenga un sensor físico, solo hay que reemplazar esta
// lógica por la lectura del hardware (p. ej. MQTT o una API de IoT).

import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';

const TEMP_MIN    = 0.5;
const TEMP_MAX    = 6.0; // TEMP_ALERTA + 1

// ── GET /temperatura ───────────────────────────────────────────────────────
export async function getTemperatura(_req: Request, res: Response) {
  try {
    let row = await prisma.temperatura.findFirst({ where: { id: 1 } });

    if (!row) {
      row = await prisma.temperatura.create({ data: { valor: 2.1 } });
    }

    // Deriva suave simulada
    const next = row.valor + (Math.random() - 0.5) * 0.4;
    const nuevo = Math.round(Math.max(TEMP_MIN, Math.min(TEMP_MAX, next)) * 10) / 10;

    await prisma.temperatura.update({ where: { id: 1 }, data: { valor: nuevo } });

    res.json({ temperatura: nuevo });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener temperatura' });
  }
}

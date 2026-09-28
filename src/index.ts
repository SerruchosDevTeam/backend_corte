// src/index.ts
// Punto de entrada del servidor Express — C.O.R.T.E. Backend

import 'dotenv/config';
import express from 'express';
import cors from 'cors';


import profileRouter from './routes/profile';
import configRouter from './routes/config';
import healthRouter from './routes/health';
import usuariosRouter from './routes/usuarios';
import authRouter from './routes/auth';
import warehousesRouter from './routes/warehouses';
import palletsRouter from './routes/pallets';
import actividadRouter from './routes/actividad';

const app = express();
const PORT = process.env.PORT ?? 3001;
const FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:3000';





// ── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({
  origin: [FRONTEND_URL, 'http://localhost:3000', 'http://localhost:3001'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json());

// ── Health check ─────────────────────────────────────────────────────────────
// El health check original ha sido reemplazado por la nueva ruta con Prisma
app.use('/health', healthRouter);

// ── Rutas API ────────────────────────────────────────────────────────────────
// El frontend llama a /api/* (configurado vía NEXT_PUBLIC_API_URL)

app.use('/api/health', healthRouter);

// Administración de usuarios persistida en MySQL
app.use('/api/usuarios', usuariosRouter);

// Autenticación
app.use('/api/auth', authRouter);
app.use('/api/profile', profileRouter);
app.use('/api/config', configRouter);

// US-09 — Gemelo Digital: grilla de bodegas
app.use('/api/warehouses', warehousesRouter);

// US-04 - Gestion de ingresos, lista de ingresos
app.use('/api/pallets', palletsRouter);

//
app.use('/api/actividad', actividadRouter);

// También montamos sin prefijo /api para flexibilidad


// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' });
});

// ── Arrancar servidor ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🍺  C.O.R.T.E. Backend corriendo en http://localhost:${PORT}`);
  console.log(`📦  Endpoints disponibles:`);

  console.log(`    GET    /health`);
  console.log(`    GET    /api/warehouses/:id/grid`);
  console.log(`    GET    /api/pallets/lista\n`);
  console.log(`    POST   /api/pallets (nuevo ingreso)\n`);
});

export default app;

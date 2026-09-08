// src/index.ts
// Punto de entrada del servidor Express — C.O.R.T.E. Backend

import 'dotenv/config';
import express from 'express';
import cors from 'cors';

import palletsRouter    from './routes/pallets';
import actividadRouter  from './routes/actividad';
import configRouter     from './routes/config';
import temperaturaRouter from './routes/temperatura';

const app  = express();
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
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ── Rutas API ────────────────────────────────────────────────────────────────
// El frontend llama a /api/* (configurado vía NEXT_PUBLIC_API_URL)
app.use('/api/pallets',    palletsRouter);
app.use('/api/actividad',  actividadRouter);
app.use('/api/config',     configRouter);
app.use('/api/temperatura', temperaturaRouter);

// También montamos sin prefijo /api para flexibilidad
app.use('/pallets',    palletsRouter);
app.use('/actividad',  actividadRouter);
app.use('/config',     configRouter);
app.use('/temperatura', temperaturaRouter);

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' });
});

// ── Arrancar servidor ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🍺  C.O.R.T.E. Backend corriendo en http://localhost:${PORT}`);
  console.log(`📦  Endpoints disponibles:`);
  console.log(`    GET    /api/pallets`);
  console.log(`    POST   /api/pallets`);
  console.log(`    PATCH  /api/pallets/:id`);
  console.log(`    POST   /api/pallets/:id/despacho`);
  console.log(`    GET    /api/actividad`);
  console.log(`    POST   /api/actividad`);
  console.log(`    GET    /api/config`);
  console.log(`    PUT    /api/config`);
  console.log(`    GET    /api/temperatura`);
  console.log(`    GET    /health\n`);
});

export default app;

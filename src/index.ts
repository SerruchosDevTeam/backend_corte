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
import organizacionRouter from './routes/organizacion';
import traspasosRouter from './routes/traspasos';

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

// HU-05 / HU-15 — Sugerencia de ubicación y organización guiada de la cámara
app.use('/api/organizacion', organizacionRouter);

// HU-18 — Bodega 2 y traspasos entre ubicaciones
app.use('/api/traspasos', traspasosRouter);

// También montamos sin prefijo /api para flexibilidad


// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' });
});

// ── Arrancar servidor ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🍺  C.O.R.T.E. Backend corriendo en http://localhost:${PORT}`);
  console.log(`📦  Endpoints disponibles:

  Estado del servicio
    GET    /health                                        Estado del backend y la base de datos
    GET    /api/health                                    Estado del backend y la base de datos

  Autenticación
    POST   /api/auth/login                                Iniciar sesión
    GET    /api/auth/me                                   Consultar la sesión actual

  Perfil
    GET    /api/profile                                   Consultar el perfil
    PUT    /api/profile                                   Actualizar el perfil y la contraseña

  Usuarios
    GET    /api/usuarios                                  Listar usuarios
    POST   /api/usuarios                                  Crear un usuario
    GET    /api/usuarios/:id                              Consultar un usuario
    PUT    /api/usuarios/:id                              Actualizar un usuario
    PATCH  /api/usuarios/:id/estado                       Cambiar el estado de un usuario

  Configuración — Envases
    GET    /api/config/envases                            Listar envases
    POST   /api/config/envases                            Crear un envase
    PUT    /api/config/envases/:id                        Actualizar un envase

  Configuración — Cervezas
    GET    /api/config/cervezas-activas                   Catálogo activo para ingresos
    GET    /api/config/colores-cervezas                   Paleta de cervezas (usuarios autenticados)
    GET    /api/config/cervezas                           Listar cervezas
    POST   /api/config/cervezas                           Crear una cerveza
    PUT    /api/config/cervezas/:id                       Actualizar una cerveza

  Configuración — Alertas
    GET    /api/config/alertas                            Listar reglas de alerta
    POST   /api/config/alertas                            Crear una regla de alerta
    PUT    /api/config/alertas/:clave                     Actualizar una regla de alerta

  Bodegas
    GET    /api/warehouses/inventory                      Consultar inventario de las tres ubicaciones
    GET    /api/warehouses/bodega-2/stock                 Consultar cajas de latas por lote en Bodega 2
    GET    /api/warehouses/locations/:location/inventory  Consultar inventario por ubicación
    GET    /api/warehouses/locations/:location/pallets/:id Consultar detalles y notas de un pallet en Patio o Bodega 2
    GET    /api/warehouses/main/grid                      Consultar la grilla de la cámara principal
    GET    /api/warehouses/:id/grid                       Consultar la grilla de una bodega

  Pallets
    GET    /api/pallets/lista                             Listar ingresos
    POST   /api/pallets                                   Registrar un ingreso
    GET    /api/pallets/permisos                          Permisos de edición y reorganización
    GET    /api/pallets/:id/edicion                       Datos y catálogos para editar
    PUT    /api/pallets/:id/datos                         Guardar edición individual
    DELETE /api/pallets/:id/patio                         Eliminar un pallet sin historial en Patio
    POST   /api/pallets/:id/devolver-patio                Devolver un pallet de Cámara a Patio
    POST   /api/pallets/reorganizar                       Reorganizar pallets
    POST   /api/pallets/despachar-varios                  Despachar varios pallets
    POST   /api/pallets/:id/despacho                      Despachar un pallet
    POST   /api/pallets/:id/notas                         Agregar nota de calidad
    PATCH  /api/pallets/:id                               Actualizar posición y nota de un pallet

  Actividad
    GET    /api/actividad                                 Consultar la actividad reciente

  Organización (HU-05 / HU-15)
    GET    /api/organizacion/plan                         Calcular plan de sugerencia y ordenamiento
    POST   /api/organizacion/ejecutar-paso                Confirmar y guardar un paso guiado

  Traspasos (HU-18)
    POST   /api/traspasos/patio-a-camara                  Traspasar pallets de Patio a Cámara
    POST   /api/traspasos/camara-a-patio                  Traspasar pallets de Cámara a Patio
    POST   /api/traspasos/hacia-bodega-2                  Desarmar pallets de latas hacia Bodega 2
    POST   /api/traspasos/desde-bodega-2                  Armar pallets desde Bodega 2 hacia Patio o Cámara
`);
});

export default app;

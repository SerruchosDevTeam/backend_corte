// src/routes/warehouses.ts
// Rutas de Bodegas — GET /api/warehouses/:id/grid

import { requireAuth } from '../middlewares/auth.middleware';
import { getWarehouseInventory } from '../controllers/warehouse-inventory.controller';
import { Router } from 'express';
import { getWarehouseGrid } from '../controllers/warehouse.controller';

const router = Router();

router.get('/locations/:location/inventory', requireAuth, getWarehouseInventory);

// GET /api/warehouses/main/grid — Cámara principal, estable entre reseeds
router.get('/main/grid', (req, res) => {
	(req.params as { id: string }).id = 'main';
	return getWarehouseGrid(req, res);
});

// GET /api/warehouses/:id/grid — Grilla completa de una bodega con pallets
router.get('/:id/grid', getWarehouseGrid);

export default router;

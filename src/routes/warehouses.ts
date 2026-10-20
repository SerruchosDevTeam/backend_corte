import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { getWarehouseInventory } from '../controllers/warehouse-inventory.controller';
import { createPatioIngreso } from '../controllers/patio-ingreso.controller';
import { getWarehouseGrid, getMainWarehouseGrid } from '../controllers/warehouse.controller';

const router = Router();
router.get('/locations/:location/inventory', requireAuth, getWarehouseInventory);
router.post('/locations/patio/ingresos', requireAuth, createPatioIngreso);
router.get('/main/grid', getMainWarehouseGrid);
router.get('/:id/grid', getWarehouseGrid);
export default router;

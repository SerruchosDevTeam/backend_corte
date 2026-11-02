import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { getCompleteInventory, getWarehouseInventory } from '../controllers/warehouse-inventory.controller';
import { getWarehouseGrid, getMainWarehouseGrid } from '../controllers/warehouse.controller';

const router = Router();
router.get('/inventory', requireAuth, getCompleteInventory);
router.get('/locations/:location/inventory', requireAuth, getWarehouseInventory);
router.get('/main/grid', getMainWarehouseGrid);
router.get('/:id/grid', getWarehouseGrid);
export default router;

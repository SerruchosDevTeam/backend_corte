import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { getCompleteInventory, getWarehouseInventory } from '../controllers/warehouse-inventory.controller';
import { getWarehouseGrid, getMainWarehouseGrid } from '../controllers/warehouse.controller';

const router = Router();
router.use(requireAuth);
router.get('/inventory', getCompleteInventory);
router.get('/locations/:location/inventory', getWarehouseInventory);
router.get('/main/grid', getMainWarehouseGrid);
router.get('/:id/grid', getWarehouseGrid);
export default router;

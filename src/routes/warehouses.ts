import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requirePatioIngreso } from '../middlewares/authorization.middleware';
import { getCompleteInventory, getWarehouseInventory, getWarehousePalletDetail } from '../controllers/warehouse-inventory.controller';
import { createPatioIngreso } from '../controllers/patio-ingreso.controller';
import { getWarehouseGrid, getMainWarehouseGrid } from '../controllers/warehouse.controller';

const router = Router();
router.use(requireAuth);
router.get('/inventory', getCompleteInventory);
router.get('/locations/:location/inventory', getWarehouseInventory);
router.get('/locations/:location/pallets/:id', getWarehousePalletDetail);
router.post('/locations/patio/ingresos', requirePatioIngreso, createPatioIngreso);
router.get('/main/grid', getMainWarehouseGrid);
router.get('/:id/grid', getWarehouseGrid);
export default router;

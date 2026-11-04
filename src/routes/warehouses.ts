import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requirePatioIngreso } from '../middlewares/authorization.middleware';
import { getWarehouseInventory, getPatioPalletDetail } from '../controllers/warehouse-inventory.controller';
import { createPatioIngreso } from '../controllers/patio-ingreso.controller';
import { getWarehouseGrid, getMainWarehouseGrid } from '../controllers/warehouse.controller';

const router = Router();
router.get('/locations/:location/inventory', requireAuth, getWarehouseInventory);
router.get('/locations/patio/pallets/:id', requireAuth, getPatioPalletDetail);
router.post('/locations/patio/ingresos', requireAuth, requirePatioIngreso, createPatioIngreso);
router.get('/main/grid', getMainWarehouseGrid);
router.get('/:id/grid', getWarehouseGrid);
export default router;

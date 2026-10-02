import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { guardarNotaCalidad, reorganizarPallets, despacharVariosPallets, despacharPallet, actualizarPallet } from '../controllers/pallet-operations.controller';

const router = Router();
router.use(requireAuth);
router.post('/reorganizar', reorganizarPallets);
router.post('/despachar-varios', despacharVariosPallets);
router.post('/:id/despacho', despacharPallet);
router.patch('/:id', actualizarPallet);
router.post('/:id/notas', guardarNotaCalidad);
export default router;

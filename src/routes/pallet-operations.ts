import { Router } from 'express';
import { listarNotasCalidad, guardarNotaCalidad, reorganizarPallets, despacharVariosPallets, despacharPallet, actualizarPallet } from '../controllers/pallet-operations.controller';

const router = Router();
router.post('/reorganizar', reorganizarPallets);
router.post('/despachar-varios', despacharVariosPallets);
router.post('/:id/despacho', despacharPallet);
router.patch('/:id', actualizarPallet);
router.post('/:id/notas', guardarNotaCalidad);
router.get('/:id/notas', listarNotasCalidad);
export default router;

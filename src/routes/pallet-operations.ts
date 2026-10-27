import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { guardarNotaCalidad, reorganizarPallets, despacharVariosPallets, despacharPallet, actualizarPallet } from '../controllers/pallet-operations.controller';

import { permisosPallet, obtenerEdicion, guardarEdicion } from '../controllers/pallet-edit.controller';
import { devolverPalletAPatio, eliminarPalletDePatio } from '../controllers/pallet-patio.controller';

const router = Router();
router.use(requireAuth);
router.get('/permisos', permisosPallet);
router.get('/:id/edicion', obtenerEdicion);
router.put('/:id/datos', guardarEdicion);
router.post('/:id/volver-patio', devolverPalletAPatio);
router.delete('/:id/patio', eliminarPalletDePatio);
router.post('/reorganizar', reorganizarPallets);
router.post('/despachar-varios', despacharVariosPallets);
router.post('/:id/despacho', despacharPallet);
router.patch('/:id', actualizarPallet);
router.post('/:id/notas', guardarNotaCalidad);
export default router;

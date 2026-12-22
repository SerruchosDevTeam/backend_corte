import { Router } from 'express';
import { listarNotasCalidad, guardarNotaCalidad, reorganizarPallets, despacharVariosPallets, despacharPallet, actualizarPallet } from '../controllers/pallet-operations.controller';

import { permisosPallet, obtenerEdicion, guardarEdicion } from '../controllers/pallet-edit.controller';
import { devolverPalletAPatio, eliminarPalletDePatio } from '../controllers/pallet-patio.controller';
import { trazabilidadPallet } from '../controllers/trazabilidad.controller';

const router = Router();
router.get('/permisos', permisosPallet);
router.get('/:id/edicion', obtenerEdicion);
router.put('/:id/datos', guardarEdicion);
router.delete('/:id/patio', eliminarPalletDePatio);
router.post('/:id/devolver-patio', devolverPalletAPatio);
router.post('/reorganizar', reorganizarPallets);
router.post('/despachar-varios', despacharVariosPallets);
router.post('/:id/despacho', despacharPallet);
router.patch('/:id', actualizarPallet);
router.post('/:id/notas', guardarNotaCalidad);
router.get('/:id/notas', listarNotasCalidad);
router.get('/:id/trazabilidad', trazabilidadPallet);
export default router;

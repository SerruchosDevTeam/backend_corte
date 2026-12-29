import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requireConfigAdmin } from '../middlewares/authorization.middleware';
import {
  listCervezasActivas, listEnvasesActivos, listColoresCervezas, listAlertasStock, changeEstado, listEnvases, createEnvase, updateEnvase,
  listCervezas, createCerveza, updateCerveza,
  listAlertas, createAlerta, updateAlerta,
  listPermisos, createCargo, updateCargoPermisos,
} from '../controllers/config.controller';

const router = Router();
router.use(requireAuth);
// La paleta es de lectura para cualquier usuario autenticado; administrar sigue restringido.
router.get('/colores-cervezas', listColoresCervezas);
router.get('/cervezas-activas', listCervezasActivas);
router.get('/envases-activos', listEnvasesActivos);
router.get('/alertas-stock', listAlertasStock);
router.use(requireConfigAdmin);
router.get('/envases', listEnvases);
router.post('/envases', createEnvase);
router.put('/envases/:id', updateEnvase);
router.get('/cervezas', listCervezas);
router.post('/cervezas', createCerveza);
router.put('/cervezas/:id', updateCerveza);
router.get('/alertas', listAlertas);
router.post('/alertas', createAlerta);
router.put('/alertas/:clave', updateAlerta);
router.patch('/envases/:id/estado', changeEstado('envases'));
router.patch('/cervezas/:id/estado', changeEstado('cervezas'));
router.patch('/alertas/:clave/estado', changeEstado('alertas'));
router.get('/permisos', listPermisos);
router.post('/cargos', createCargo);
router.put('/cargos/:id/permisos', updateCargoPermisos);
export default router;

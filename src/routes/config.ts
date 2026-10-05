import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requireConfigAdmin } from '../middlewares/authorization.middleware';
import {
  listCervezasActivas, listColoresCervezas, changeEstado, listEnvases, createEnvase, updateEnvase,
  listCervezas, createCerveza, updateCerveza,
  listAlertas, createAlerta, updateAlerta, getParametros, updateParametros,
} from '../controllers/config.controller';

const router = Router();
router.use(requireAuth);
// La paleta es de lectura para cualquier usuario autenticado; administrar sigue restringido.
router.get('/colores-cervezas', listColoresCervezas);
router.get('/cervezas-activas', listCervezasActivas);
// Umbrales, capacidades y reglas activas: los usan las alertas y el ingreso de todos los cargos.
router.get('/parametros', getParametros);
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
router.put('/parametros', updateParametros);
router.patch('/envases/:id/estado', changeEstado('envases'));
router.patch('/cervezas/:id/estado', changeEstado('cervezas'));
router.patch('/alertas/:clave/estado', changeEstado('alertas'));
export default router;

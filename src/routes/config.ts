import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requireConfigAdmin } from '../middlewares/authorization.middleware';
import {
  changeEstado, listEnvases, createEnvase, updateEnvase,
  listCervezas, createCerveza, updateCerveza,
  listAlertas, createAlerta, updateAlerta,
} from '../controllers/config.controller';

const router = Router();
router.use(requireAuth);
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
export default router;

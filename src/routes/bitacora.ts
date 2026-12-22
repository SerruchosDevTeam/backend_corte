import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requireBitacoraAcceso } from '../middlewares/authorization.middleware';
import { getBitacora, getBitacoraUsuarios } from '../controllers/bitacora.controller';

const router = Router();
router.use(requireAuth);
router.use(requireBitacoraAcceso);
router.get('/usuarios', getBitacoraUsuarios);
router.get('/', getBitacora);
export default router;
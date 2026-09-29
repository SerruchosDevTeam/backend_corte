import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { getActividad } from '../controllers/actividad.controller';

const router = Router();
router.get('/', requireAuth, getActividad);
export default router;

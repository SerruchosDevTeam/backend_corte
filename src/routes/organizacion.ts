import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { getPlanOrganizacion, postEjecutarPasoOrganizacion } from '../controllers/organizacion.controller';

const router = Router();
router.use(requireAuth);

router.get('/plan', getPlanOrganizacion);
router.post('/ejecutar-paso', postEjecutarPasoOrganizacion);

export default router;

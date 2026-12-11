import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import {
  postCamaraAPatio,
  postDesdeBodega2,
  postHaciaBodega2,
  postPatioACamara,
} from '../controllers/traspasos.controller';

const router = Router();
router.use(requireAuth);

router.post('/patio-a-camara', postPatioACamara);
router.post('/camara-a-patio', postCamaraAPatio);
router.post('/hacia-bodega-2', postHaciaBodega2);
router.post('/desde-bodega-2', postDesdeBodega2);

export default router;

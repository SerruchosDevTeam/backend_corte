// src/routes/actividad.ts

import { Router } from 'express';
import { listActividad, createActividad } from '../controllers/actividad.controller';

const router = Router();

router.get('/', listActividad);
router.post('/', createActividad);

export default router;

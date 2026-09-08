// src/routes/temperatura.ts

import { Router } from 'express';
import { getTemperatura } from '../controllers/temperatura.controller';

const router = Router();

router.get('/', getTemperatura);

export default router;

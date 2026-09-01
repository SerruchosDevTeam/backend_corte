// src/routes/pallets.ts

import { Router } from 'express';
import {
  listPallets,
  createPallet,
  updatePallet,
  despacharPallet,
} from '../controllers/pallets.controller';

const router = Router();

router.get('/', listPallets);
router.post('/', createPallet);
router.patch('/:id', updatePallet);
router.post('/:id/despacho', despacharPallet);

export default router;

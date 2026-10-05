import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import operationsRouter from './pallet-operations';
import { crearPallet, getListaIngresos, ubicarPallet } from '../controllers/pallet.controller';

const router = Router();

// GET /api/pallets/lista — Devuelve todos los pallets en cámara para la vista de ingresos
router.get('/lista', requireAuth, getListaIngresos);

// POST /api/pallets — Registra un pallet en el patio (sesión obligatoria: registra el autor)
router.post('/', requireAuth, crearPallet);

// POST /api/pallets/:id/ubicar — Pasa un pallet del patio a la cámara
router.post('/:id/ubicar', requireAuth, ubicarPallet);

router.use(operationsRouter);

export default router;
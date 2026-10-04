import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import operationsRouter from './pallet-operations';
import { crearPallet, getListaIngresos } from '../controllers/pallet.controller';

const router = Router();

// GET /api/pallets/lista — Devuelve todos los pallets en cámara para la vista de ingresos
router.get('/lista', requireAuth, getListaIngresos);

// POST /api/pallets — Ingresa un nuevo pallet desde el modal (sesión obligatoria: registra el autor)
router.post('/', requireAuth, crearPallet);

router.use(operationsRouter);

export default router;
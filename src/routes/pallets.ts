import { Router } from 'express';
import { getListaIngresos } from '../controllers/pallet.controller';

const router = Router();

// GET /api/pallets/lista — Devuelve todos los pallets en cámara para la vista de ingresos
router.get('/lista', getListaIngresos);

export default router;
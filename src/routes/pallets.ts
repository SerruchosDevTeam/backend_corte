import { Router } from 'express';
import operationsRouter from './pallet-operations';
import { crearPallet, getListaIngresos } from '../controllers/pallet.controller';


const router = Router();



// GET /api/pallets/lista — Devuelve todos los pallets en cámara para la vista de ingresos
router.get('/lista', getListaIngresos);

// POST /api/pallets — Ingresa un nuevo pallet desde el modal
router.post('/', crearPallet);

router.use(operationsRouter);

export default router;
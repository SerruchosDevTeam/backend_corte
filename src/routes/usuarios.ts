import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { requireUsuariosAdmin } from '../middlewares/authorization.middleware';
import { listUsuarios, listCargos, createUsuario, getUsuario, updateUsuario, setUsuarioEstado } from '../controllers/usuarios.controller';

const router = Router();
router.use(requireAuth);
router.use(requireUsuariosAdmin);
router.get('/', listUsuarios);
router.get('/cargos', listCargos);
router.post('/', createUsuario);
router.get('/:id', getUsuario);
router.put('/:id', updateUsuario);
router.patch('/:id/estado', setUsuarioEstado);
export default router;

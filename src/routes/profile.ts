import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { getProfile, updateProfile } from '../controllers/profile.controller';

const router = Router();
router.use(requireAuth);
router.get('/', getProfile);
router.put('/', updateProfile);
export default router;

import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware';
import { validate } from '../middlewares/validate.middleware';
import { loginSchema } from '../schemas/auth.schema';
import { login, getSession } from '../controllers/auth.controller';

const router = Router();
router.post('/login', validate(loginSchema), login);
router.get('/me', requireAuth, getSession);
export default router;

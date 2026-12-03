import { Router } from 'express';
import { signIn, signOut, signUp } from '../controllers/auth.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { authRateLimiter } from '../middleware/rate-limit.middleware';
import { validateRequest } from '../middleware/validate.middleware';
import { signInSchema, signUpSchema } from '../validation/auth.validation';

// Public auth endpoints are rate limited and validated; signout requires a
// live, non-revoked access token.
export const authRouter = Router();

authRouter.post('/signup', authRateLimiter, validateRequest({ body: signUpSchema }), signUp);
authRouter.post('/signin', authRateLimiter, validateRequest({ body: signInSchema }), signIn);
authRouter.post('/signout', requireAuth, signOut);

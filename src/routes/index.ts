import { Router } from 'express';
import { authRouter } from './auth.routes';
import { repoRouter } from './repository.routes';

// Mounts versioned feature routers. New modules are added here only after
// their validation, controller, and service layers exist.
export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/repos', repoRouter);

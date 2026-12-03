import { Router } from 'express';
import { authRouter } from './auth.routes';
import { chatRouter } from './chat.routes';
import { repoRouter } from './repository.routes';

// Mounts versioned feature routers. New modules are added here only after
// their validation, controller, and service layers exist.
export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
// Chat session routes own /repos/:id/sessions, so mount them before the repo router.
apiRouter.use(chatRouter);
apiRouter.use('/repos', repoRouter);

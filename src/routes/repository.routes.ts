import { Router } from 'express';
import {
  connectRepo,
  deleteRepo,
  getRepo,
  getRepoStatus,
  listRepos,
  syncRepo,
} from '../controllers/repository.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { aiRateLimiter } from '../middleware/rate-limit.middleware';
import { validateRequest } from '../middleware/validate.middleware';
import {
  connectRepoSchema,
  listReposQuerySchema,
  repoIdParamSchema,
} from '../validation/repository.validation';

// Indexing endpoints are authenticated by default; connect and sync are AI
// rate limited because they trigger clone + embedding work.
export const repoRouter = Router();

repoRouter.use(requireAuth);

repoRouter.post('/', aiRateLimiter, validateRequest({ body: connectRepoSchema }), connectRepo);
repoRouter.get('/', validateRequest({ query: listReposQuerySchema }), listRepos);
repoRouter.get('/:id', validateRequest({ params: repoIdParamSchema }), getRepo);
repoRouter.get('/:id/status', validateRequest({ params: repoIdParamSchema }), getRepoStatus);
repoRouter.post('/:id/sync', aiRateLimiter, validateRequest({ params: repoIdParamSchema }), syncRepo);
repoRouter.delete('/:id', validateRequest({ params: repoIdParamSchema }), deleteRepo);

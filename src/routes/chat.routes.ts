import { Router } from 'express';
import {
  askRepoQuestion,
  createRepoSession,
  deleteRepoSession,
  getRepoSession,
  listRepoSessions,
  listSessionMessages,
} from '../controllers/chat.controller';
import { requireAuth } from '../middleware/auth.middleware';
import { aiRateLimiter } from '../middleware/rate-limit.middleware';
import { validateRequest } from '../middleware/validate.middleware';
import {
  askQuestionSchema,
  createRepoSessionSchema,
  listMessagesQuerySchema,
  listSessionsQuerySchema,
  repoSessionParamsSchema,
  sessionParamsSchema,
} from '../validation/chat.validation';

// Session and message routes are authenticated; create/ask use the AI limiter
// because they can trigger provider work.
export const chatRouter = Router();

chatRouter.post(
  '/repos/:repoId/sessions',
  requireAuth,
  aiRateLimiter,
  validateRequest({ params: repoSessionParamsSchema, body: createRepoSessionSchema }),
  createRepoSession,
);
chatRouter.get(
  '/repos/:repoId/sessions',
  requireAuth,
  validateRequest({ params: repoSessionParamsSchema, query: listSessionsQuerySchema }),
  listRepoSessions,
);
chatRouter.get(
  '/sessions/:sessionId',
  requireAuth,
  validateRequest({ params: sessionParamsSchema }),
  getRepoSession,
);
chatRouter.get(
  '/sessions/:sessionId/messages',
  requireAuth,
  validateRequest({ params: sessionParamsSchema, query: listMessagesQuerySchema }),
  listSessionMessages,
);
chatRouter.post(
  '/sessions/:sessionId/messages',
  requireAuth,
  aiRateLimiter,
  validateRequest({ params: sessionParamsSchema, body: askQuestionSchema }),
  askRepoQuestion,
);
chatRouter.delete(
  '/sessions/:sessionId',
  requireAuth,
  validateRequest({ params: sessionParamsSchema }),
  deleteRepoSession,
);

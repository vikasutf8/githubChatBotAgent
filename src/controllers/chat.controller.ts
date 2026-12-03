import type { Request } from 'express';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import * as chatService from '../services/chat.service';
import type {
  AskQuestionBody,
  CreateRepoSessionBody,
  ListMessagesQuery,
  ListSessionsQuery,
  RepoSessionParams,
  SessionParams,
} from '../validation/chat.validation';
import { ApiError } from '../utils/api-error';
import { sendSuccess } from '../utils/api-response';
import { asyncHandler } from '../utils/async-handler';

function requireUserId(req: Request): string {
  if (req.user === undefined) {
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.AUTH_REQUIRED, MESSAGES.AUTH_REQUIRED);
  }

  return req.user.id;
}

/**
 * POST /repos/:repoId/sessions — creates a session for one ready repository.
 */
export const createRepoSession = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as RepoSessionParams;
  const body = req.body as CreateRepoSessionBody;

  const session = await chatService.createRepoSession(userId, params.repoId, body);

  sendSuccess(res, session, HTTP_STATUS.CREATED);
});

/**
 * GET /repos/:repoId/sessions — lists the caller's sessions for a repository.
 */
export const listRepoSessions = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as RepoSessionParams;
  const query = req.query as unknown as ListSessionsQuery;

  const result = await chatService.listRepoSessions(userId, params.repoId, query);

  sendSuccess(res, result);
});

/**
 * GET /sessions/:sessionId — returns one chat session.
 */
export const getRepoSession = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as SessionParams;

  const session = await chatService.getRepoSession(userId, params.sessionId);

  sendSuccess(res, session);
});

/**
 * GET /sessions/:sessionId/messages — lists messages in a chat session.
 */
export const listSessionMessages = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as SessionParams;
  const query = req.query as unknown as ListMessagesQuery;

  const result = await chatService.listSessionMessages(userId, params.sessionId, query);

  sendSuccess(res, result);
});

/**
 * POST /sessions/:sessionId/messages — asks a question and returns the answer
 * with structured sources.
 */
export const askRepoQuestion = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as SessionParams;
  const body = req.body as AskQuestionBody;

  const result = await chatService.askRepoQuestion(userId, params.sessionId, body);

  sendSuccess(res, result);
});

/**
 * DELETE /sessions/:sessionId — deletes a chat session and its messages.
 */
export const deleteRepoSession = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as SessionParams;

  await chatService.deleteRepoSession(userId, params.sessionId);

  res.status(HTTP_STATUS.NO_CONTENT).send();
});

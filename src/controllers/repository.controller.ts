import type { Request } from 'express';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import * as repoService from '../services/repo.service';
import type {
  ConnectRepoBody,
  ListReposQuery,
  RepoIdParam,
} from '../validation/repository.validation';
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
 * POST /repos — connects a GitHub repository and starts background indexing.
 */
export const connectRepo = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const body = req.body as ConnectRepoBody;

  const workspace = await repoService.connectRepository({ userId, repoUrl: body.repoUrl });

  sendSuccess(res, workspace, HTTP_STATUS.CREATED);
});

/**
 * GET /repos — lists the caller's repository workspaces.
 */
export const listRepos = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const query = req.query as unknown as ListReposQuery;

  const result = await repoService.listRepoWorkspaces(userId, query);

  sendSuccess(res, result);
});

/**
 * GET /repos/:id — returns one repository workspace.
 */
export const getRepo = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as RepoIdParam;

  const workspace = await repoService.getRepoWorkspace(userId, params.id);

  sendSuccess(res, workspace);
});

/**
 * GET /repos/:id/status — returns current indexing status for one workspace.
 */
export const getRepoStatus = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as RepoIdParam;

  const workspace = await repoService.getRepoWorkspace(userId, params.id);

  sendSuccess(res, workspace);
});

/**
 * POST /repos/:id/sync — claims the sync lock and re-indexes in the background.
 */
export const syncRepo = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as RepoIdParam;

  const workspace = await repoService.triggerRepoIndexing(userId, params.id);

  sendSuccess(res, workspace, HTTP_STATUS.ACCEPTED);
});

/**
 * DELETE /repos/:id — removes the workspace, its sessions/messages, vectors,
 * and cloned files.
 */
export const deleteRepo = asyncHandler(async (req, res) => {
  const userId = requireUserId(req);
  const params = req.params as unknown as RepoIdParam;

  await repoService.deleteRepoWorkspace(userId, params.id);

  res.status(HTTP_STATUS.NO_CONTENT).send();
});

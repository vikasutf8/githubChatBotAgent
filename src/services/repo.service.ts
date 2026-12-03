import { randomBytes } from 'node:crypto';
import { type FilterQuery, Types } from 'mongoose';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { RepoMessageModel } from '../models/repo-message.model';
import { RepoSessionModel } from '../models/repo-session.model';
import { RepoWorkspaceModel, type RepoWorkspace } from '../models/repo-workspace.model';
import type {
  ConnectRepoInput,
  RepoWorkspaceListResult,
  RepoWorkspaceSummary,
} from '../types/repo.types';
import type { ListReposQuery } from '../validation/repository.validation';
import { ApiError } from '../utils/api-error';
import { buildPaginationMeta } from '../utils/pagination';
import { parseGitHubRepoInput } from '../utils/github-url';
import { buildPineconeIndexName } from '../utils/repo-index-name';
import { traceStep } from '../utils/trace';
import { removeRepositoryDirectory } from './clone.service';
import { assertEmbeddingConfigured } from './embedding.service';
import { fetchRepositoryMetadata } from './github.service';
import { startIndexingInBackground } from './indexing.service';
import { assertVectorStoreConfigured, deleteRepoIndex } from './vector.service';

type RepoWorkspaceRecord = RepoWorkspace & { _id: Types.ObjectId };

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function repoNotFound(): ApiError {
  return new ApiError(HTTP_STATUS.NOT_FOUND, ERROR_CODES.REPO_NOT_FOUND, MESSAGES.REPO_NOT_FOUND);
}

function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  return (error as { code?: number }).code === 11000;
}

function isSyncActive(workspace: RepoWorkspaceRecord, nowMs: number): boolean {
  if (workspace.status !== 'syncing' || workspace.syncLockedAt === undefined) {
    return false;
  }

  return nowMs - workspace.syncLockedAt.getTime() < env.SYNC_LOCK_TTL_MS;
}

function toRepoWorkspaceSummary(workspace: RepoWorkspaceRecord): RepoWorkspaceSummary {
  return {
    id: workspace._id.toString(),
    repoCryptoId: workspace.repoCryptoId,
    repoFullName: workspace.repoFullName,
    repoUrl: workspace.repoUrl,
    defaultBranch: workspace.defaultBranch,
    pineconeIndexName:
      workspace.pineconeIndexName ??
      buildPineconeIndexName(workspace.repoFullName, workspace.repoCryptoId),
    status: workspace.status,
    ...(workspace.commitSha !== undefined ? { commitSha: workspace.commitSha } : {}),
    fileCount: workspace.fileCount,
    chunkCount: workspace.chunkCount,
    ...(workspace.lastSyncedAt !== undefined ? { lastSyncedAt: workspace.lastSyncedAt } : {}),
    ...(workspace.lastError !== undefined ? { lastError: workspace.lastError } : {}),
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

/**
 * Connects a GitHub repository to the caller's account.
 *
 * Steps: validate the repo URL, verify provider configuration and GitHub
 * access, create the crypto id (`repo-<cryptoId>` clone folder and
 * `<repoName>-<cryptoId>` Pinecone index), create the workspace document (its
 * ObjectId is what repo sessions reference), then start background indexing.
 *
 * @throws ApiError 400 invalid URL, 404 inaccessible repo, 409 already
 *   connected, 422 repo too large, 503 AI providers not configured
 */
export async function connectRepository(input: ConnectRepoInput): Promise<RepoWorkspaceSummary> {
  const parsedRepo = parseGitHubRepoInput(input.repoUrl);
  traceStep('REPO-1', 'repository input parsed', { repoFullName: parsedRepo.fullName });

  assertEmbeddingConfigured();
  assertVectorStoreConfigured();
  traceStep('REPO-2', 'AI providers configured');

  const metadata = await fetchRepositoryMetadata(parsedRepo.fullName);

  if (metadata.sizeKb * 1024 > env.MAX_REPO_SIZE_BYTES) {
    traceStep('REPO-ERR', 'repository exceeds configured size limit', {
      repoFullName: metadata.repoFullName,
      sizeKb: metadata.sizeKb,
    });
    throw new ApiError(
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      ERROR_CODES.REPO_TOO_LARGE,
      MESSAGES.REPO_TOO_LARGE,
    );
  }

  traceStep('REPO-3', 'repository metadata accepted', {
    repoFullName: metadata.repoFullName,
    defaultBranch: metadata.defaultBranch,
    sizeKb: metadata.sizeKb,
  });

  // Step 2: cryptographically unique per-repo id.
  const repoCryptoId = randomBytes(16).toString('hex');
  const pineconeIndexName = buildPineconeIndexName(metadata.repoFullName, repoCryptoId);
  traceStep('REPO-4', 'repository crypto id generated', {
    repoCryptoId,
    pineconeIndexName,
  });

  try {
    const workspace = await RepoWorkspaceModel.create({
      userId: toObjectId(input.userId),
      repoCryptoId,
      repoFullName: metadata.repoFullName,
      repoUrl: parsedRepo.canonicalUrl,
      defaultBranch: metadata.defaultBranch,
      pineconeIndexName,
      status: 'syncing',
      syncLockedAt: new Date(),
      fileCount: 0,
      chunkCount: 0,
    });

    logger.info(
      { workspaceId: workspace._id.toString(), repoFullName: workspace.repoFullName },
      'Repository workspace created',
    );
    traceStep('REPO-5', 'workspace document created', {
      workspaceId: workspace._id.toString(),
      status: workspace.status,
      pineconeIndexName: workspace.pineconeIndexName,
    });

    startIndexingInBackground(workspace._id.toString());
    traceStep('REPO-6', 'background indexing scheduled', {
      workspaceId: workspace._id.toString(),
    });

    return toRepoWorkspaceSummary(workspace);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (isDuplicateKeyError(error)) {
      throw new ApiError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.REPO_ALREADY_CONNECTED,
        MESSAGES.REPO_ALREADY_CONNECTED,
      );
    }

    throw error;
  }
}

/**
 * Lists the caller's repo workspaces, newest first, with pagination metadata.
 */
export async function listRepoWorkspaces(
  userId: string,
  query: ListReposQuery,
): Promise<RepoWorkspaceListResult> {
  const filter: FilterQuery<RepoWorkspace> = { userId: toObjectId(userId) };

  if (query.status !== undefined) {
    filter.status = query.status;
  }

  traceStep('LIST-1', 'loading repository workspaces', {
    page: query.page,
    limit: query.limit,
    status: query.status ?? 'all',
  });

  const [workspaces, totalItems] = await Promise.all([
    RepoWorkspaceModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .lean()
      .exec(),
    RepoWorkspaceModel.countDocuments(filter).maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS).exec(),
  ]);

  traceStep('LIST-2', 'repository workspaces loaded', {
    itemCount: workspaces.length,
    totalItems,
  });

  return {
    items: workspaces.map((workspace) => toRepoWorkspaceSummary(workspace)),
    pagination: buildPaginationMeta(query.page, query.limit, totalItems),
  };
}

/**
 * Loads one workspace owned by the caller.
 *
 * @throws ApiError 404 when the workspace does not exist or is not owned
 */
export async function getRepoWorkspace(
  userId: string,
  workspaceId: string,
): Promise<RepoWorkspaceSummary> {
  traceStep('DETAIL-1', 'loading repository workspace', { workspaceId });

  const workspace = await RepoWorkspaceModel.findOne({
    _id: toObjectId(workspaceId),
    userId: toObjectId(userId),
  })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .lean()
    .exec();

  if (!workspace) {
    throw repoNotFound();
  }

  traceStep('DETAIL-2', 'repository workspace loaded', {
    workspaceId,
    status: workspace.status,
  });

  return toRepoWorkspaceSummary(workspace);
}

/**
 * Atomically claims the sync lock and starts re-indexing in the background.
 * A lock older than SYNC_LOCK_TTL_MS is treated as a crashed sync and may be
 * reclaimed, so a dead process cannot block the repo forever.
 *
 * @throws ApiError 404 not owned, 409 when another sync is running
 */
export async function triggerRepoIndexing(
  userId: string,
  workspaceId: string,
): Promise<RepoWorkspaceSummary> {
  assertEmbeddingConfigured();
  assertVectorStoreConfigured();

  const userObjectId = toObjectId(userId);
  const workspaceObjectId = toObjectId(workspaceId);
  const staleLockThreshold = new Date(Date.now() - env.SYNC_LOCK_TTL_MS);

  traceStep('SYNC-1', 'claiming sync lock', { workspaceId });

  const workspace = await RepoWorkspaceModel.findOneAndUpdate(
    {
      _id: workspaceObjectId,
      userId: userObjectId,
      $or: [
        { syncLockedAt: { $exists: false } },
        { syncLockedAt: null },
        { syncLockedAt: { $lt: staleLockThreshold } },
      ],
    },
    {
      $set: { status: 'syncing', syncLockedAt: new Date() },
      $unset: { lastError: '' },
    },
    { new: true },
  )
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();

  if (!workspace) {
    const workspaceExists = await RepoWorkspaceModel.exists({
      _id: workspaceObjectId,
      userId: userObjectId,
    }).maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS);

    if (!workspaceExists) {
      throw repoNotFound();
    }

    traceStep('SYNC-ERR', 'sync already in progress', { workspaceId });
    throw new ApiError(
      HTTP_STATUS.CONFLICT,
      ERROR_CODES.SYNC_IN_PROGRESS,
      MESSAGES.SYNC_IN_PROGRESS,
    );
  }

  logger.info(
    { workspaceId: workspace._id.toString(), repoFullName: workspace.repoFullName },
    'Repository re-indexing started',
  );
  traceStep('SYNC-2', 'sync lock claimed', {
    workspaceId: workspace._id.toString(),
    repoFullName: workspace.repoFullName,
  });

  startIndexingInBackground(workspace._id.toString());
  traceStep('SYNC-3', 'background indexing scheduled', {
    workspaceId: workspace._id.toString(),
  });

  return toRepoWorkspaceSummary(workspace);
}

/**
 * Deletes a workspace, its sessions and messages, its dedicated Pinecone
 * index, and the cloned directory. Active syncs are rejected to avoid a
 * background job re-writing vectors after cleanup.
 *
 * @throws ApiError 404 not owned, 409 while indexing is active
 */
export async function deleteRepoWorkspace(userId: string, workspaceId: string): Promise<void> {
  const userObjectId = toObjectId(userId);
  traceStep('DELETE-1', 'loading repository workspace for delete', { workspaceId });

  const workspace = await RepoWorkspaceModel.findOne({
    _id: toObjectId(workspaceId),
    userId: userObjectId,
  })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();

  if (!workspace) {
    throw repoNotFound();
  }

  if (isSyncActive(workspace, Date.now())) {
    traceStep('DELETE-ERR', 'workspace delete blocked by active sync', { workspaceId });
    throw new ApiError(
      HTTP_STATUS.CONFLICT,
      ERROR_CODES.SYNC_IN_PROGRESS,
      MESSAGES.SYNC_IN_PROGRESS,
    );
  }

  const pineconeIndexName =
    workspace.pineconeIndexName ??
    buildPineconeIndexName(workspace.repoFullName, workspace.repoCryptoId);

  traceStep('DELETE-2', 'deleting repository Pinecone index', {
    workspaceId,
    pineconeIndexName,
  });

  try {
    await deleteRepoIndex(pineconeIndexName);
    traceStep('DELETE-3', 'repository Pinecone index deleted', { workspaceId });
  } catch (error) {
    // Orphaned vectors are preferable to refusing the user's delete request.
    logger.warn(
      {
        workspaceId: workspace._id.toString(),
        errorName: error instanceof Error ? error.name : 'UnknownError',
      },
      'Vector cleanup failed during workspace delete',
    );
  }

  traceStep('DELETE-4', 'deleting sessions and messages', { workspaceId });
  await Promise.all([
    RepoMessageModel.deleteMany({ repoWorkspaceId: workspace._id, userId: userObjectId })
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec(),
    RepoSessionModel.deleteMany({ repoWorkspaceId: workspace._id, userId: userObjectId })
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec(),
  ]);
  traceStep('DELETE-5', 'sessions and messages deleted', { workspaceId });

  await RepoWorkspaceModel.deleteOne({ _id: workspace._id, userId: userObjectId })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();
  traceStep('DELETE-6', 'workspace document deleted', { workspaceId });

  await removeRepositoryDirectory(workspace.repoCryptoId);
  traceStep('DELETE-7', 'clone directory cleanup requested', {
    workspaceId,
    repoCryptoId: workspace.repoCryptoId,
  });

  logger.info(
    { workspaceId: workspace._id.toString(), repoFullName: workspace.repoFullName },
    'Repository workspace deleted',
  );
  traceStep('DELETE-8', 'repository workspace deleted', {
    workspaceId,
    repoFullName: workspace.repoFullName,
  });
}

import { createHash } from 'node:crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { RepoWorkspaceModel } from '../models/repo-workspace.model';
import type { CodeChunk, IndexingResult, SourceFileMetadata } from '../types/repo.types';
import { ApiError } from '../utils/api-error';
import { chunkFileContent } from './chunk.service';
import {
  cloneRepository,
  createRepositoryDirectory,
  removeRepositoryDirectory,
  resolveHeadCommitSha,
} from './clone.service';
import { embedDocumentChunks } from './embedding.service';
import { loadRepositoryFiles } from './repo-file.service';
import { deleteRepoVectors, upsertChunkVectors } from './vector.service';
import { buildPineconeIndexName } from '../utils/repo-index-name';
import { traceDetail, traceStep } from '../utils/trace';

type ChunkWithFile = {
  file: SourceFileMetadata;
  chunk: CodeChunk;
};

function repoTooLarge(): ApiError {
  return new ApiError(HTTP_STATUS.UNPROCESSABLE_ENTITY, ERROR_CODES.REPO_TOO_LARGE, MESSAGES.REPO_TOO_LARGE);
}

function noIndexableFiles(): ApiError {
  return new ApiError(
    HTTP_STATUS.UNPROCESSABLE_ENTITY,
    ERROR_CODES.NO_INDEXABLE_FILES,
    MESSAGES.NO_INDEXABLE_FILES,
  );
}

function hashFilePath(relativePath: string): string {
  return createHash('sha256').update(relativePath, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Extends the sync lock while a long-running index is still making progress.
 * Without this, a slow clone/embedding run could outlive SYNC_LOCK_TTL_MS and
 * let another sync (or delete) start against the same repository index.
 *
 * @throws ApiError when the workspace vanished or is no longer syncing
 */
async function refreshSyncLock(workspaceId: string): Promise<void> {
  const result = await RepoWorkspaceModel.updateOne(
    { _id: workspaceId, status: 'syncing' },
    { $set: { syncLockedAt: new Date() } },
  )
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();

  if (result.matchedCount === 0) {
    throw new ApiError(HTTP_STATUS.CONFLICT, ERROR_CODES.SYNC_FAILED, MESSAGES.SYNC_FAILED);
  }
}

async function markIndexingFailed(workspaceId: string, safeMessage: string): Promise<void> {
  try {
    await RepoWorkspaceModel.updateOne(
      { _id: workspaceId },
      {
        $set: { status: 'failed', lastError: safeMessage.slice(0, 500) },
        $unset: { syncLockedAt: '' },
      },
    )
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec();
  } catch (error) {
    logger.error(
      {
        workspaceId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Failed to persist indexing failure status',
    );
  }
}

/**
 * Indexes one repository workspace end to end: clone (folder named
 * `repo-<cryptoId>`), load source files with metadata, chunk, embed, replace
 * the repository's dedicated Pinecone index vectors, and persist sync results.
 *
 * The caller owns the sync lock. Failures are persisted as status `failed`
 * with a safe message before rethrowing.
 *
 * @throws ApiError when the repo cannot be cloned, read, or embedded
 */
export async function runIndexing(workspaceId: string): Promise<IndexingResult> {
  const workspace = await RepoWorkspaceModel.findById(workspaceId)
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();

  if (!workspace) {
    traceStep('IDX-ERR', 'workspace not found before indexing', { workspaceId });
    throw new ApiError(HTTP_STATUS.NOT_FOUND, ERROR_CODES.REPO_NOT_FOUND, MESSAGES.REPO_NOT_FOUND);
  }

  const startedAt = Date.now();
  const pineconeIndexName =
    workspace.pineconeIndexName ??
    buildPineconeIndexName(workspace.repoFullName, workspace.repoCryptoId);

  traceStep('IDX-1', 'indexing started', {
    workspaceId,
    repoFullName: workspace.repoFullName,
    pineconeIndexName,
  });

  try {
    traceStep('IDX-2', 'workspace loaded', {
      workspaceId,
      repoFullName: workspace.repoFullName,
      branch: workspace.defaultBranch,
    });

    // Step 3: clone into a fresh repo-<cryptoId> directory.
    const repositoryDirectory = await createRepositoryDirectory(workspace.repoCryptoId);
    traceStep('IDX-3', 'clone directory prepared', { repoCryptoId: workspace.repoCryptoId });

    await cloneRepository(workspace.repoUrl, repositoryDirectory);
    traceStep('IDX-4', 'repository clone completed');
    await refreshSyncLock(workspaceId);

    const commitSha = await resolveHeadCommitSha(repositoryDirectory);
    traceStep('IDX-5', 'commit SHA resolved', { commitSha });

    // Step 4: load the complete codebase with file metadata.
    traceStep('IDX-6', 'scanning repository files');
    const loadedFiles = await loadRepositoryFiles(repositoryDirectory);
    traceStep('IDX-7', 'repository files loaded', {
      fileCount: loadedFiles.files.length,
      skippedFileCount: loadedFiles.skippedFileCount,
    });
    await refreshSyncLock(workspaceId);

    if (loadedFiles.files.length === 0) {
      traceStep('IDX-ERR', 'no indexable files found');
      throw noIndexableFiles();
    }

    // Step 5: create chunks and enforce the chunk budget.
    traceStep('IDX-8', 'chunking repository files', { fileCount: loadedFiles.files.length });
    const chunksWithFiles: ChunkWithFile[] = [];

    for (const file of loadedFiles.files) {
      const fileChunks = await chunkFileContent(file.content);
      traceDetail('IDX-FILE', 'file chunked', {
        filePath: file.relativePath,
        chunkCount: fileChunks.length,
      });

      for (const chunk of fileChunks) {
        chunksWithFiles.push({ file, chunk });
      }

      if (chunksWithFiles.length > env.MAX_CHUNKS_PER_REPO) {
        traceStep('IDX-ERR', 'chunk budget exceeded', {
          chunkCount: chunksWithFiles.length,
          maxChunks: env.MAX_CHUNKS_PER_REPO,
        });
        throw repoTooLarge();
      }
    }

    if (chunksWithFiles.length === 0) {
      traceStep('IDX-ERR', 'no chunks produced from indexable files');
      throw noIndexableFiles();
    }

    traceStep('IDX-9', 'chunks created', {
      chunkCount: chunksWithFiles.length,
      fileCount: loadedFiles.files.length,
    });

    // Steps 6-7: replace the repo vectors, embed in batches, upsert vectors.
    await refreshSyncLock(workspaceId);

    traceStep('IDX-10', 'clearing repository vectors', {
      pineconeIndexName,
    });
    await deleteRepoVectors(pineconeIndexName);
    traceStep('IDX-11', 'repository vectors cleared');

    const totalBatches = Math.ceil(chunksWithFiles.length / env.EMBEDDING_BATCH_SIZE);
    let embeddedChunkCount = 0;

    for (let offset = 0; offset < chunksWithFiles.length; offset += env.EMBEDDING_BATCH_SIZE) {
      const batchNumber = Math.floor(offset / env.EMBEDDING_BATCH_SIZE) + 1;
      const batch = chunksWithFiles.slice(offset, offset + env.EMBEDDING_BATCH_SIZE);

      traceStep('IDX-12', `embedding batch ${batchNumber}/${totalBatches} started`, {
        batchSize: batch.length,
      });
      const embeddings = await embedDocumentChunks(batch.map(({ chunk }) => chunk.text));
      traceStep('IDX-13', `embedding batch ${batchNumber}/${totalBatches} completed`, {
        vectorCount: embeddings.length,
      });

      const records = batch.map(({ file, chunk }, batchIndex) => {
        const embedding = embeddings[batchIndex];

        if (embedding === undefined) {
          throw new ApiError(
            HTTP_STATUS.BAD_GATEWAY,
            ERROR_CODES.EMBEDDING_ERROR,
            MESSAGES.EMBEDDING_ERROR,
          );
        }

        return {
          id: `${workspace.repoCryptoId}-${hashFilePath(file.relativePath)}-${chunk.chunkIndex}`,
          values: embedding,
          metadata: {
            repoId: workspace._id.toString(),
            repoCryptoId: workspace.repoCryptoId,
            repoFullName: workspace.repoFullName,
            branch: workspace.defaultBranch,
            commitSha,
            filePath: file.relativePath,
            language: file.language,
            chunkIndex: chunk.chunkIndex,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            contentHash: chunk.contentHash,
            text: chunk.text,
          },
        };
      });

      traceStep('IDX-14', `upsert batch ${batchNumber}/${totalBatches} started`, {
        recordCount: records.length,
      });
      await upsertChunkVectors(pineconeIndexName, records);
      traceStep('IDX-15', `upsert batch ${batchNumber}/${totalBatches} completed`, {
        recordCount: records.length,
      });
      await refreshSyncLock(workspaceId);
      embeddedChunkCount += batch.length;
    }

    // Step 8: persist the indexed snapshot on the workspace document.
    await RepoWorkspaceModel.updateOne(
      { _id: workspace._id },
      {
        $set: {
          status: 'ready',
          commitSha,
          fileCount: loadedFiles.files.length,
          chunkCount: embeddedChunkCount,
          lastSyncedAt: new Date(),
        },
        $unset: { lastError: '', syncLockedAt: '' },
      },
    )
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec();

    const durationMs = Date.now() - startedAt;
    logger.info(
      {
        workspaceId,
        repoFullName: workspace.repoFullName,
        fileCount: loadedFiles.files.length,
        chunkCount: embeddedChunkCount,
        skippedFileCount: loadedFiles.skippedFileCount,
        durationMs,
      },
      'Repository indexing completed',
    );
    traceStep('IDX-16', 'workspace marked ready', {
      workspaceId,
      fileCount: loadedFiles.files.length,
      chunkCount: embeddedChunkCount,
      commitSha,
    });
    traceStep('IDX-17', 'indexing completed', { workspaceId, durationMs });

    return {
      commitSha,
      fileCount: loadedFiles.files.length,
      chunkCount: embeddedChunkCount,
    };
  } catch (error) {
    const safeMessage = error instanceof ApiError ? error.message : MESSAGES.SYNC_FAILED;
    const errorCode = error instanceof ApiError ? error.code : ERROR_CODES.SYNC_FAILED;

    await markIndexingFailed(workspaceId, safeMessage);

    logger.error(
      {
        workspaceId,
        repoFullName: workspace.repoFullName,
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Repository indexing failed',
    );
    traceStep('IDX-ERR', 'indexing failed', {
      workspaceId,
      errorCode,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      durationMs: Date.now() - startedAt,
    });

    throw error;
  } finally {
    await removeRepositoryDirectory(workspace.repoCryptoId);
    traceStep('IDX-18', 'temporary clone cleanup finished', { workspaceId });
  }
}

/**
 * Kicks off indexing without blocking the HTTP response. Failures are already
 * persisted and logged by `runIndexing`, so this catch only marks completion.
 */
export function startIndexingInBackground(workspaceId: string): void {
  void runIndexing(workspaceId).catch((error: unknown) => {
    logger.debug(
      {
        workspaceId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Background repository indexing finished with an error',
    );
  });
}

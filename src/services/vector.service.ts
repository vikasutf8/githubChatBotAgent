import {
  Errors,
  Pinecone,
  type PineconeRecord,
  type RecordMetadata,
} from '@pinecone-database/pinecone';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from '../utils/api-error';
import { retryWithBackoff } from '../utils/retry';
import { withTimeout } from '../utils/timeout';
import { traceDetail, traceStep } from '../utils/trace';

export type ChunkVectorRecord = {
  id: string;
  values: number[];
  metadata: RecordMetadata;
};

export type RepoVectorMatch = {
  id: string;
  score: number;
  metadata?: RecordMetadata;
};

let pineconeClient: Pinecone | null = null;
const indexClientByName = new Map<string, ReturnType<Pinecone['index']>>();
const indexReadyByName = new Map<string, Promise<void>>();

function vectorStoreFailure(): ApiError {
  return new ApiError(
    HTTP_STATUS.BAD_GATEWAY,
    ERROR_CODES.VECTOR_STORE_ERROR,
    MESSAGES.VECTOR_STORE_ERROR,
  );
}

function getPineconeClient(): Pinecone {
  if (env.PINECONE_API_KEY.trim() === '') {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      MESSAGES.SERVICE_UNAVAILABLE,
    );
  }

  // Retries are handled by retryWithBackoff so every call gets one policy.
  pineconeClient ??= new Pinecone({ apiKey: env.PINECONE_API_KEY, maxRetries: 0 });

  return pineconeClient;
}

function getPineconeIndex(indexName: string): ReturnType<Pinecone['index']> {
  let index = indexClientByName.get(indexName);

  if (index === undefined) {
    index = getPineconeClient().index({ name: indexName });
    indexClientByName.set(indexName, index);
  }

  return index;
}

/**
 * Fails fast when Pinecone is not configured so repository connects return a
 * 503 instead of leaving a permanently failed workspace.
 *
 * @throws ApiError 503 when PINECONE_API_KEY is missing
 */
export function assertVectorStoreConfigured(): void {
  if (env.PINECONE_API_KEY.trim() === '') {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      MESSAGES.SERVICE_UNAVAILABLE,
    );
  }
}

async function prepareVectorIndex(indexName: string): Promise<void> {
  const client = getPineconeClient();

  traceStep('VEC-1', 'checking repository Pinecone index', { indexName });

  try {
    const indexList = await retryWithBackoff(
      () => withTimeout(client.listIndexes(), env.PINECONE_TIMEOUT_MS),
      { attempts: 3 },
    );

    const indexExists = indexList.indexes?.some((index) => index.name === indexName) ?? false;

    if (indexExists) {
      traceStep('VEC-2', 'repository Pinecone index already exists', { indexName });
      return;
    }

    traceStep('VEC-3', 'creating repository Pinecone index', {
      indexName,
      dimension: env.EMBEDDING_DIMENSION,
    });

    // Each repository gets its own index named repoName-<cryptoId>, so vector
    // data and search isolation are physical rather than namespace-scoped.
    await client.indexes.create({
      name: indexName,
      dimension: env.EMBEDDING_DIMENSION,
      metric: 'cosine',
      spec: {
        serverless: {
          cloud: env.PINECONE_CLOUD,
          region: env.PINECONE_REGION,
        },
      },
      waitUntilReady: true,
      timeout: env.PINECONE_READY_TIMEOUT_MS,
      suppressConflicts: true,
    });

    logger.info(
      { indexName, dimension: env.EMBEDDING_DIMENSION },
      'Repository Pinecone index created',
    );
    traceStep('VEC-4', 'repository Pinecone index created', { indexName });
  } catch (error) {
    logger.warn(
      {
        indexName,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Pinecone index preparation failed',
    );

    if (error instanceof ApiError) {
      throw error;
    }

    throw vectorStoreFailure();
  }
}

/**
 * Ensures the repository's Pinecone index exists before any data-plane call.
 * Readiness is cached per index name so repeat syncs skip control-plane
 * requests; a failed preparation clears the cache so the next sync retries.
 */
export function ensureVectorIndexReady(indexName: string): Promise<void> {
  let readyPromise = indexReadyByName.get(indexName);

  if (readyPromise === undefined) {
    readyPromise = prepareVectorIndex(indexName).catch((error: unknown) => {
      indexReadyByName.delete(indexName);
      throw error;
    });
    indexReadyByName.set(indexName, readyPromise);
  }

  return readyPromise;
}

/**
 * Upserts chunk vectors into the repository's dedicated Pinecone index in
 * bounded batches. Upserts are idempotent by chunk id, so retries cannot
 * duplicate records.
 *
 * @throws ApiError 502 when Pinecone rejects the write
 */
export async function upsertChunkVectors(
  indexName: string,
  records: ChunkVectorRecord[],
): Promise<void> {
  if (records.length === 0) {
    return;
  }

  await ensureVectorIndexReady(indexName);
  const index = getPineconeIndex(indexName);

  traceStep('VEC-5', 'upserting repository vectors', {
    indexName,
    recordCount: records.length,
  });

  try {
    for (let offset = 0; offset < records.length; offset += env.UPSERT_BATCH_SIZE) {
      const batch = records.slice(offset, offset + env.UPSERT_BATCH_SIZE) as Array<
        PineconeRecord<RecordMetadata>
      >;

      traceDetail('VEC-6', 'upsert sub-batch sent', {
        indexName,
        batchSize: batch.length,
      });

      await retryWithBackoff(
        () => withTimeout(index.upsert({ records: batch }), env.PINECONE_TIMEOUT_MS),
        { attempts: 3 },
      );
    }
  } catch (error) {
    logger.warn(
      {
        indexName,
        recordCount: records.length,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Pinecone vector upsert failed',
    );
    traceStep('VEC-ERR', 'vector upsert failed', {
      indexName,
      recordCount: records.length,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });

    if (error instanceof ApiError) {
      throw error;
    }

    throw vectorStoreFailure();
  }

  traceStep('VEC-7', 'repository vectors upserted', {
    indexName,
    recordCount: records.length,
  });
}

/**
 * Removes every vector from a repository's dedicated index before a fresh sync.
 * A newly created index has no vectors, so a 404 from deleteAll is a no-op.
 *
 * @throws ApiError 502 when Pinecone rejects the delete
 */
export async function deleteRepoVectors(indexName: string): Promise<void> {
  await ensureVectorIndexReady(indexName);
  const index = getPineconeIndex(indexName);

  traceStep('VEC-8', 'deleting repository vectors', { indexName });

  try {
    await retryWithBackoff(
      () => withTimeout(index.deleteAll(), env.PINECONE_TIMEOUT_MS),
      {
        attempts: 3,
        shouldRetry: (error) => !(error instanceof Errors.PineconeNotFoundError),
      },
    );
  } catch (error) {
    // A brand-new repo has no vectors yet, so Pinecone returns 404 for
    // deleteAll. That is equivalent to an empty index, not a failure.
    if (error instanceof Errors.PineconeNotFoundError) {
      traceStep('VEC-9', 'repository index already empty', { indexName });
      return;
    }

    logger.warn(
      {
        indexName,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Pinecone repository vector delete failed',
    );
    traceStep('VEC-ERR', 'repository vector delete failed', {
      indexName,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });

    if (error instanceof ApiError) {
      throw error;
    }

    throw vectorStoreFailure();
  }

  traceStep('VEC-9', 'repository vectors deleted', { indexName });
}

/**
 * Deletes the repository's entire Pinecone index when its workspace is
 * removed. Missing indexes are treated as already cleaned up.
 *
 * @throws ApiError 502 when Pinecone rejects the index deletion
 */
export async function deleteRepoIndex(indexName: string): Promise<void> {
  const client = getPineconeClient();

  traceStep('VEC-10', 'deleting repository Pinecone index', { indexName });

  try {
    await retryWithBackoff(
      () => withTimeout(client.indexes.delete(indexName), env.PINECONE_TIMEOUT_MS),
      {
        attempts: 3,
        shouldRetry: (error) => !(error instanceof Errors.PineconeNotFoundError),
      },
    );
  } catch (error) {
    if (error instanceof Errors.PineconeNotFoundError) {
      indexClientByName.delete(indexName);
      indexReadyByName.delete(indexName);
      traceStep('VEC-11', 'repository Pinecone index already absent', { indexName });
      return;
    }

    logger.warn(
      {
        indexName,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Pinecone index delete failed',
    );
    traceStep('VEC-ERR', 'repository index delete failed', {
      indexName,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });

    if (error instanceof ApiError) {
      throw error;
    }

    throw vectorStoreFailure();
  }

  indexClientByName.delete(indexName);
  indexReadyByName.delete(indexName);
  traceStep('VEC-11', 'repository Pinecone index deleted', { indexName });
}


/**
 * Queries one repository's dedicated index for the most similar chunks.
 * Reads are safe to retry; a missing index means the workspace needs a re-sync
 * rather than a provider outage.
 *
 * @throws ApiError 409 when the index does not exist, 502 on provider failure
 */
export async function queryRepoVectors(
  indexName: string,
  queryVector: number[],
  topK: number,
): Promise<RepoVectorMatch[]> {
  const index = getPineconeIndex(indexName);
  const startedAt = Date.now();

  traceStep('VEC-12', 'querying repository vectors', {
    indexName,
    topK,
  });

  try {
    const response = await retryWithBackoff(
      () =>
        withTimeout(
          index.query({
            vector: queryVector,
            topK,
            includeMetadata: true,
            includeValues: false,
          }),
          env.PINECONE_TIMEOUT_MS,
        ),
      {
        attempts: 3,
        shouldRetry: (error) => !(error instanceof Errors.PineconeNotFoundError),
      },
    );

    const matches = response.matches.map((match) => ({
      id: match.id,
      score: typeof match.score === 'number' ? match.score : 0,
      ...(match.metadata !== undefined ? { metadata: match.metadata } : {}),
    }));

    traceStep('VEC-13', 'repository vector query completed', {
      indexName,
      matchCount: matches.length,
      durationMs: Date.now() - startedAt,
    });

    return matches;
  } catch (error) {
    if (error instanceof Errors.PineconeNotFoundError) {
      traceStep('VEC-ERR', 'repository index not found for query', { indexName });
      throw new ApiError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.REPO_INDEX_UNAVAILABLE,
        MESSAGES.REPO_INDEX_UNAVAILABLE,
      );
    }

    if (error instanceof ApiError) {
      throw error;
    }

    logger.warn(
      {
        indexName,
        topK,
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Pinecone vector query failed',
    );
    traceStep('VEC-ERR', 'repository vector query failed', {
      indexName,
      topK,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    throw vectorStoreFailure();
  }
}

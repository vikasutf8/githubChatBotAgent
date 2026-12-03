import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from '../utils/api-error';
import { retryWithBackoff } from '../utils/retry';
import { traceDetail, traceStep } from '../utils/trace';

const EMBEDDING_TASK_TYPE = 'RETRIEVAL_DOCUMENT';

let embeddingClient: GoogleGenAI | null = null;

function getEmbeddingClient(): GoogleGenAI {
  if (env.GEMINI_API_KEY.trim() === '') {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      MESSAGES.SERVICE_UNAVAILABLE,
    );
  }

  embeddingClient ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

  return embeddingClient;
}

function embeddingFailure(): ApiError {
  return new ApiError(HTTP_STATUS.BAD_GATEWAY, ERROR_CODES.EMBEDDING_ERROR, MESSAGES.EMBEDDING_ERROR);
}

/**
 * Fails fast when the embedding provider is not configured so repository
 * connects do not create a workspace that can never be indexed.
 *
 * @throws ApiError 503 when GEMINI_API_KEY is missing
 */
export function assertEmbeddingConfigured(): void {
  if (env.GEMINI_API_KEY.trim() === '') {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      MESSAGES.SERVICE_UNAVAILABLE,
    );
  }
}

/**
 * Embeds document chunks with the retrieval-document task type.
 * Inputs are batched to respect provider limits; retries are safe because
 * embedding generation is idempotent.
 *
 * @returns One vector per input text, in the same order
 * @throws ApiError 502 when the provider fails or returns malformed vectors
 */
export async function embedDocumentChunks(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }

  const client = getEmbeddingClient();
  const embeddings: number[][] = [];
  const startedAt = Date.now();

  traceStep('EMB-1', 'embedding generation started', {
    textCount: texts.length,
    model: env.GEMINI_EMBEDDING_MODEL,
    dimension: env.EMBEDDING_DIMENSION,
  });

  try {
    for (let offset = 0; offset < texts.length; offset += env.EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(offset, offset + env.EMBEDDING_BATCH_SIZE);
      const batchNumber = Math.floor(offset / env.EMBEDDING_BATCH_SIZE) + 1;
      traceDetail('EMB-2', 'embedding API call sent', {
        batchNumber,
        batchSize: batch.length,
      });

      const response = await retryWithBackoff(
        () =>
          client.models.embedContent({
            model: env.GEMINI_EMBEDDING_MODEL,
            contents: batch,
            config: {
              taskType: EMBEDDING_TASK_TYPE,
              outputDimensionality: env.EMBEDDING_DIMENSION,
              httpOptions: { timeout: env.GEMINI_TIMEOUT_MS },
            },
          }),
        { attempts: 3 },
      );
      const batchEmbeddings = response.embeddings;

      if (batchEmbeddings === undefined || batchEmbeddings.length !== batch.length) {
        throw embeddingFailure();
      }

      for (const embedding of batchEmbeddings) {
        if (
          embedding.values === undefined ||
          embedding.values.length !== env.EMBEDDING_DIMENSION
        ) {
          throw embeddingFailure();
        }

        embeddings.push(embedding.values);
      }

      traceDetail('EMB-3', 'embedding API response received', {
        batchNumber,
        vectorCount: batchEmbeddings.length,
      });
    }
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    logger.warn(
      {
        embeddingCount: texts.length,
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Embedding generation failed',
    );
    traceStep('EMB-ERR', 'embedding generation failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
      durationMs: Date.now() - startedAt,
    });
    throw embeddingFailure();
  }

  const durationMs = Date.now() - startedAt;
  logger.info({ embeddingCount: embeddings.length, durationMs }, 'Embeddings generated');
  traceStep('EMB-4', 'embedding generation completed', {
    embeddingCount: embeddings.length,
    durationMs,
  });

  return embeddings;
}

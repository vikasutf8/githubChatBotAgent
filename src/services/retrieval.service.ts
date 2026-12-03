import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { RetrievalMatch } from '../types/chat.types';
import { traceStep } from '../utils/trace';
import { embedQuery } from './embedding.service';
import { queryRepoVectors } from './vector.service';

const sourceMetadataSchema = z
  .object({
    repoFullName: z.string().trim().min(1),
    filePath: z.string().trim().min(1),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    commitSha: z.string().trim().min(1),
    text: z.string().min(1),
  })
  .refine((metadata) => metadata.endLine >= metadata.startLine, {
    message: 'endLine must be greater than or equal to startLine',
  });

export type RetrieveRepoChunksInput = {
  repoFullName: string;
  indexName: string;
  question: string;
};

/**
 * Retrieves the highest-scoring chunks for one repository. The caller must
 * already have verified workspace ownership and readiness; this service only
 * performs query embedding, vector search, metadata validation, and ranking.
 *
 * @returns Validated matches sorted by descending score, capped at top-K
 * @throws ApiError when the embedding provider or Pinecone fails
 */
export async function retrieveRepoChunks(
  input: RetrieveRepoChunksInput,
): Promise<RetrievalMatch[]> {
  const startedAt = Date.now();

  traceStep('RET-1', 'retrieving repository chunks', {
    repoFullName: input.repoFullName,
    indexName: input.indexName,
    topK: env.RETRIEVAL_TOP_K,
    scoreThreshold: env.RETRIEVAL_SCORE_THRESHOLD,
    questionLength: input.question.length,
  });

  const queryVector = await embedQuery(input.question);
  traceStep('RET-2', 'question embedded', {
    repoFullName: input.repoFullName,
    dimension: queryVector.length,
  });

  const vectorMatches = await queryRepoVectors(
    input.indexName,
    queryVector,
    env.RETRIEVAL_TOP_K,
  );

  const matchesByLocation = new Map<string, RetrievalMatch>();
  let invalidMetadataCount = 0;
  let belowThresholdCount = 0;

  for (const vectorMatch of vectorMatches) {
    if (vectorMatch.score < env.RETRIEVAL_SCORE_THRESHOLD) {
      belowThresholdCount += 1;
      continue;
    }

    const parsedMetadata = sourceMetadataSchema.safeParse(vectorMatch.metadata);

    if (!parsedMetadata.success) {
      invalidMetadataCount += 1;
      continue;
    }

    const metadata = parsedMetadata.data;
    const locationKey = [
      metadata.repoFullName,
      metadata.filePath,
      metadata.startLine,
      metadata.endLine,
    ].join(':');

    const match: RetrievalMatch = {
      repoFullName: metadata.repoFullName,
      filePath: metadata.filePath,
      startLine: metadata.startLine,
      endLine: metadata.endLine,
      commitSha: metadata.commitSha,
      score: vectorMatch.score,
      text: metadata.text,
    };

    const existingMatch = matchesByLocation.get(locationKey);

    if (existingMatch === undefined || (match.score ?? 0) > (existingMatch.score ?? 0)) {
      matchesByLocation.set(locationKey, match);
    }
  }

  const matches = [...matchesByLocation.values()]
    .sort((first, second) => (second.score ?? 0) - (first.score ?? 0))
    .slice(0, env.RETRIEVAL_TOP_K);

  if (invalidMetadataCount > 0) {
    logger.warn(
      {
        repoFullName: input.repoFullName,
        invalidMetadataCount,
        matchCount: vectorMatches.length,
      },
      'Ignored Pinecone matches with invalid metadata',
    );
  }

  traceStep('RET-3', 'repository chunks ranked', {
    repoFullName: input.repoFullName,
    rawMatchCount: vectorMatches.length,
    usableMatchCount: matches.length,
    belowThresholdCount,
    invalidMetadataCount,
    durationMs: Date.now() - startedAt,
  });

  return matches;
}

import { GoogleGenAI } from '@google/genai';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { logger } from '../config/logger';
import {
  ERROR_CODES,
  HTTP_STATUS,
  MESSAGES,
} from '../constants';
import {
  INVALID_CITATION_ANSWER,
  PROMPT_VERSION,
} from '../constants/prompts';
import { RepoMessageModel, type RepoMessage } from '../models/repo-message.model';
import { RepoSessionModel, type RepoSession } from '../models/repo-session.model';
import {
  RepoWorkspaceModel,
  type RepoWorkspace,
} from '../models/repo-workspace.model';
import type {
  ChatAnswerResult,
  ChatMessageListResult,
  ChatMessageSummary,
  ChatSessionListResult,
  ChatSessionSummary,
  ChatSource,
  ChatTokenUsage,
  RagPrompt,
} from '../types/chat.types';
import type {
  AskQuestionBody,
  CreateRepoSessionBody,
  ListMessagesQuery,
  ListSessionsQuery,
} from '../validation/chat.validation';
import { ApiError } from '../utils/api-error';
import { buildPaginationMeta } from '../utils/pagination';
import { buildPineconeIndexName } from '../utils/repo-index-name';
import { traceStep } from '../utils/trace';
import { retryWithBackoff } from '../utils/retry';
import { withTimeout } from '../utils/timeout';
import {
  buildNotFoundAnswer,
  buildRagPrompt,
  hasValidCitations,
} from './rag.service';
import { retrieveRepoChunks } from './retrieval.service';

type RepoSessionRecord = RepoSession & { _id: Types.ObjectId };
type RepoMessageRecord = RepoMessage & { _id: Types.ObjectId };
type RepoWorkspaceRecord = RepoWorkspace & { _id: Types.ObjectId };

type GenerateAnswerResult = {
  answer: string;
  tokenUsage: ChatTokenUsage;
};

let chatClient: GoogleGenAI | null = null;

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function sessionNotFound(): ApiError {
  return new ApiError(
    HTTP_STATUS.NOT_FOUND,
    ERROR_CODES.SESSION_NOT_FOUND,
    MESSAGES.SESSION_NOT_FOUND,
  );
}

function repoNotFound(): ApiError {
  return new ApiError(HTTP_STATUS.NOT_FOUND, ERROR_CODES.REPO_NOT_FOUND, MESSAGES.REPO_NOT_FOUND);
}

function repoNotReady(): ApiError {
  return new ApiError(HTTP_STATUS.CONFLICT, ERROR_CODES.REPO_NOT_READY, MESSAGES.REPO_NOT_READY);
}

function chatFailure(): ApiError {
  return new ApiError(HTTP_STATUS.BAD_GATEWAY, ERROR_CODES.CHAT_ERROR, MESSAGES.CHAT_ERROR);
}

function toChatSessionSummary(session: RepoSessionRecord): ChatSessionSummary {
  return {
    id: session._id.toString(),
    repoWorkspaceId: session.repoWorkspaceId.toString(),
    repoSessionName: session.repoSessionName,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

function toChatMessageSummary(message: RepoMessageRecord): ChatMessageSummary {
  const sources =
    message.sources === undefined
      ? undefined
      : message.sources.map((source) => ({
          repoFullName: source.repoFullName,
          filePath: source.filePath,
          startLine: source.startLine,
          endLine: source.endLine,
          ...(source.commitSha !== undefined ? { commitSha: source.commitSha } : {}),
          ...(source.score !== undefined ? { score: source.score } : {}),
        }));

  return {
    id: message._id.toString(),
    role: message.role,
    content: message.content,
    ...(sources !== undefined ? { sources } : {}),
    ...(message.tokenUsage !== undefined ? { tokenUsage: message.tokenUsage } : {}),
    createdAt: message.createdAt,
  };
}

async function loadOwnedSession(userId: string, sessionId: string): Promise<RepoSessionRecord> {
  const session = (await RepoSessionModel.findOne({
    _id: toObjectId(sessionId),
    userId: toObjectId(userId),
  })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .lean()
    .exec()) as RepoSessionRecord | null;

  if (session === null) {
    throw sessionNotFound();
  }

  return session;
}

async function loadOwnedWorkspace(
  userId: string,
  workspaceId: string,
): Promise<RepoWorkspaceRecord | null> {
  return (await RepoWorkspaceModel.findOne({
    _id: toObjectId(workspaceId),
    userId: toObjectId(userId),
  })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .lean()
    .exec()) as RepoWorkspaceRecord | null;
}

function getChatClient(): GoogleGenAI {
  if (env.GEMINI_API_KEY.trim() === '') {
    throw new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.SERVICE_UNAVAILABLE,
      MESSAGES.SERVICE_UNAVAILABLE,
    );
  }

  chatClient ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

  return chatClient;
}

async function generateAnswer(prompt: RagPrompt): Promise<GenerateAnswerResult> {
  const client = getChatClient();
  const startedAt = Date.now();

  traceStep('GEN-1', 'answer generation started', {
    promptVersion: PROMPT_VERSION,
    sourceCount: prompt.sources.length,
    estimatedPromptTokens: prompt.estimatedPromptTokens,
    model: env.GEMINI_CHAT_MODEL,
  });

  try {
    const response = await retryWithBackoff(
      () =>
        withTimeout(
          client.models.generateContent({
            model: env.GEMINI_CHAT_MODEL,
            contents: prompt.turns.map((turn) => ({
              role: turn.role,
              parts: [{ text: turn.content }],
            })),
            config: {
              systemInstruction: prompt.systemInstruction,
              temperature: env.CHAT_TEMPERATURE,
              maxOutputTokens: env.MAX_OUTPUT_TOKENS,
              httpOptions: { timeout: env.GEMINI_TIMEOUT_MS },
            },
          }),
          env.GEMINI_TIMEOUT_MS,
        ),
      { attempts: 2 },
    );

    const answer = response.text?.trim();

    if (answer === undefined || answer === '') {
      throw chatFailure();
    }

    const usage = response.usageMetadata;
    const tokenUsage: ChatTokenUsage = {
      promptTokens: usage?.promptTokenCount ?? prompt.estimatedPromptTokens,
      ...(usage?.candidatesTokenCount !== undefined
        ? { completionTokens: usage.candidatesTokenCount }
        : {}),
    };

    traceStep('GEN-2', 'answer generated', {
      promptVersion: PROMPT_VERSION,
      sourceCount: prompt.sources.length,
      promptTokens: tokenUsage.promptTokens,
      completionTokens: tokenUsage.completionTokens,
      durationMs: Date.now() - startedAt,
    });

    return { answer, tokenUsage };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    logger.warn(
      {
        promptVersion: PROMPT_VERSION,
        sourceCount: prompt.sources.length,
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        err: error,
      },
      'Gemini answer generation failed',
    );
    traceStep('GEN-ERR', 'answer generation failed', {
      promptVersion: PROMPT_VERSION,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    throw chatFailure();
  }
}

async function loadRecentHistory(
  userId: string,
  session: RepoSessionRecord,
): Promise<ChatMessageSummary[]> {
  const messages = (await RepoMessageModel.find({
    repoSessionId: session._id,
    userId: toObjectId(userId),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(env.CHAT_HISTORY_WINDOW)
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .lean()
    .exec()) as RepoMessageRecord[];

  return messages.reverse().map(toChatMessageSummary);
}

type PersistExchangeInput = {
  userId: string;
  session: RepoSessionRecord;
  question: string;
  answer: string;
  sources: ChatSource[];
  tokenUsage: ChatTokenUsage;
};

/**
 * Persists a completed exchange only after retrieval/generation succeeds.
 * A deleted session is treated as gone; if the session disappears between the
 * check and the insert, the inserted messages are removed again.
 */
async function persistExchange(input: PersistExchangeInput): Promise<void> {
  const userObjectId = toObjectId(input.userId);
  const sessionExists = await RepoSessionModel.exists({
    _id: input.session._id,
    userId: userObjectId,
  }).maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS);

  if (sessionExists === null) {
    throw sessionNotFound();
  }

  await RepoMessageModel.insertMany(
    [
      {
        userId: userObjectId,
        repoSessionId: input.session._id,
        repoWorkspaceId: input.session.repoWorkspaceId,
        role: 'user',
        content: input.question,
      },
      {
        userId: userObjectId,
        repoSessionId: input.session._id,
        repoWorkspaceId: input.session.repoWorkspaceId,
        role: 'assistant',
        content: input.answer,
        ...(input.sources.length > 0 ? { sources: input.sources } : {}),
        tokenUsage: input.tokenUsage,
      },
    ],
    { ordered: true },
  );

  const updatedSession = await RepoSessionModel.updateOne(
    { _id: input.session._id, userId: userObjectId },
    { $set: { updatedAt: new Date() } },
  ).maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS);

  if (updatedSession.matchedCount === 0) {
    await RepoMessageModel.deleteMany({
      repoSessionId: input.session._id,
      userId: userObjectId,
    })
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec();
    throw sessionNotFound();
  }

  traceStep('MSG-2', 'chat exchange persisted', {
    sessionId: input.session._id.toString(),
    sourceCount: input.sources.length,
    promptTokens: input.tokenUsage.promptTokens,
    completionTokens: input.tokenUsage.completionTokens,
  });
}

/**
 * Creates a session for one ready repository workspace owned by the caller.
 *
 * @throws ApiError 404 when the workspace is missing/not owned, 409 when it is
 *   not ready for chat
 */
export async function createRepoSession(
  userId: string,
  repoId: string,
  input: CreateRepoSessionBody,
): Promise<ChatSessionSummary> {
  traceStep('SESSION-1', 'creating repository chat session', { repoId });

  const workspace = await loadOwnedWorkspace(userId, repoId);

  if (workspace === null) {
    throw repoNotFound();
  }

  if (workspace.status !== 'ready') {
    throw repoNotReady();
  }

  const session = (await RepoSessionModel.create({
    userId: toObjectId(userId),
    repoWorkspaceId: workspace._id,
    repoSessionName: input.repoSessionName,
  })) as RepoSessionRecord;

  traceStep('SESSION-2', 'repository chat session created', {
    sessionId: session._id.toString(),
    repoId,
  });

  return toChatSessionSummary(session);
}

/**
 * Lists sessions for a repository owned by the caller, newest activity first.
 *
 * @throws ApiError 404 when the workspace does not exist or is not owned
 */
export async function listRepoSessions(
  userId: string,
  repoId: string,
  query: ListSessionsQuery,
): Promise<ChatSessionListResult> {
  const workspace = await loadOwnedWorkspace(userId, repoId);

  if (workspace === null) {
    throw repoNotFound();
  }

  const filter = {
    userId: toObjectId(userId),
    repoWorkspaceId: workspace._id,
  };

  traceStep('SESSION-3', 'loading repository chat sessions', {
    repoId,
    page: query.page,
    limit: query.limit,
  });

  const [sessions, totalItems] = await Promise.all([
    RepoSessionModel.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .lean()
      .exec() as Promise<RepoSessionRecord[]>,
    RepoSessionModel.countDocuments(filter)
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec(),
  ]);

  traceStep('SESSION-4', 'repository chat sessions loaded', {
    repoId,
    itemCount: sessions.length,
    totalItems,
  });

  return {
    items: sessions.map(toChatSessionSummary),
    pagination: buildPaginationMeta(query.page, query.limit, totalItems),
  };
}

/**
 * Loads one chat session owned by the caller.
 *
 * @throws ApiError 404 when the session is missing or not owned
 */
export async function getRepoSession(
  userId: string,
  sessionId: string,
): Promise<ChatSessionSummary> {
  traceStep('SESSION-5', 'loading repository chat session', { sessionId });
  const session = await loadOwnedSession(userId, sessionId);
  return toChatSessionSummary(session);
}

/**
 * Lists messages for one chat session owned by the caller in chronological
 * order, oldest first, so the latest message appears at the end.
 *
 * @throws ApiError 404 when the session is missing or not owned
 */
export async function listSessionMessages(
  userId: string,
  sessionId: string,
  query: ListMessagesQuery,
): Promise<ChatMessageListResult> {
  const session = await loadOwnedSession(userId, sessionId);
  const filter = {
    repoSessionId: session._id,
    userId: toObjectId(userId),
  };

  traceStep('MSG-1', 'loading chat messages', {
    sessionId,
    page: query.page,
    limit: query.limit,
  });

  const [messages, totalItems] = await Promise.all([
    RepoMessageModel.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .lean()
      .exec() as Promise<RepoMessageRecord[]>,
    RepoMessageModel.countDocuments(filter)
      .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
      .exec(),
  ]);

  return {
    items: messages.map(toChatMessageSummary),
    pagination: buildPaginationMeta(query.page, query.limit, totalItems),
  };
}

/**
 * Deletes one chat session and all of its messages. The repository workspace
 * and its vectors are not affected.
 *
 * @throws ApiError 404 when the session is missing or not owned
 */
export async function deleteRepoSession(userId: string, sessionId: string): Promise<void> {
  const session = await loadOwnedSession(userId, sessionId);
  const userObjectId = toObjectId(userId);

  traceStep('SESSION-6', 'deleting repository chat session', { sessionId });

  await RepoMessageModel.deleteMany({
    repoSessionId: session._id,
    userId: userObjectId,
  })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();

  await RepoSessionModel.deleteOne({
    _id: session._id,
    userId: userObjectId,
  })
    .maxTimeMS(env.MONGODB_QUERY_TIMEOUT_MS)
    .exec();

  traceStep('SESSION-7', 'repository chat session deleted', { sessionId });
}

/**
 * Answers one question in a session using the repository's indexed chunks.
 * The question is embedded, retrieved, and answered only from the final
 * prompt context. Messages are persisted only after a successful exchange.
 *
 * @throws ApiError 404 when session/workspace is missing or not owned, 409
 *   when the workspace is not ready, 400 for prompt budget overflow, 502 for
 *   provider failures
 */
export async function askRepoQuestion(
  userId: string,
  sessionId: string,
  input: AskQuestionBody,
): Promise<ChatAnswerResult> {
  const session = await loadOwnedSession(userId, sessionId);
  const workspace = await loadOwnedWorkspace(userId, session.repoWorkspaceId.toString());

  if (workspace === null) {
    throw repoNotFound();
  }

  if (workspace.status !== 'ready') {
    throw repoNotReady();
  }

  const indexName =
    workspace.pineconeIndexName ??
    buildPineconeIndexName(workspace.repoFullName, workspace.repoCryptoId);

  traceStep('CHAT-1', 'chat question received', {
    sessionId,
    repoFullName: workspace.repoFullName,
    questionLength: input.content.length,
  });

  const history = await loadRecentHistory(userId, session);
  const matches = await retrieveRepoChunks({
    repoFullName: workspace.repoFullName,
    indexName,
    question: input.content,
  });

  if (matches.length === 0) {
    const answer = buildNotFoundAnswer(workspace.repoFullName);
    const tokenUsage: ChatTokenUsage = { promptTokens: 0, completionTokens: 0 };

    await persistExchange({
      userId,
      session,
      question: input.content,
      answer,
      sources: [],
      tokenUsage,
    });

    traceStep('CHAT-2', 'chat question had no indexed evidence', { sessionId });
    return { answer, sources: [], tokenUsage };
  }

  const prompt = buildRagPrompt({
    question: input.content,
    matches,
    history,
  });

  if (prompt.sources.length === 0) {
    const answer = buildNotFoundAnswer(workspace.repoFullName);
    const tokenUsage: ChatTokenUsage = { promptTokens: 0, completionTokens: 0 };

    await persistExchange({
      userId,
      session,
      question: input.content,
      answer,
      sources: [],
      tokenUsage,
    });

    return { answer, sources: [], tokenUsage };
  }

  const generated = await generateAnswer(prompt);
  let answer = generated.answer;
  let sources = prompt.sources;

  if (!hasValidCitations(answer, sources)) {
    traceStep('GEN-3', 'answer had invalid citations; using safe fallback', {
      sessionId,
      sourceCount: sources.length,
      citationCheckFailed: true,
    });
    answer = INVALID_CITATION_ANSWER;
    sources = [];
  }

  await persistExchange({
    userId,
    session,
    question: input.content,
    answer,
    sources,
    tokenUsage: generated.tokenUsage,
  });

  traceStep('CHAT-2', 'chat question answered', {
    sessionId,
    sourceCount: sources.length,
    promptTokens: generated.tokenUsage.promptTokens,
    completionTokens: generated.tokenUsage.completionTokens,
  });

  return {
    answer,
    sources,
    tokenUsage: generated.tokenUsage,
  };
}

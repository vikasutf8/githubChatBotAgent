import { env } from '../config/env';
import {
  NOT_FOUND_ANSWER_TEMPLATE,
  PROMPT_VERSION,
  QUERY_SYSTEM_PROMPT,
} from '../constants/prompts';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import type {
  ChatMessageSummary,
  ChatSource,
  ChatTurn,
  RagPrompt,
  RetrievalMatch,
} from '../types/chat.types';
import { ApiError } from '../utils/api-error';
import { traceStep } from '../utils/trace';

const CHARS_PER_TOKEN = 4;

/**
 * Conservative token estimate used for prompt budgeting. It is intentionally
 * dependency-free; the provider's usage metadata is still stored after a
 * successful generation.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function promptTooLarge(): ApiError {
  return new ApiError(
    HTTP_STATUS.BAD_REQUEST,
    ERROR_CODES.PROMPT_TOO_LARGE,
    MESSAGES.PROMPT_TOO_LARGE,
  );
}

/**
 * Builds the deterministic answer used when retrieval finds no usable code.
 */
export function buildNotFoundAnswer(repoFullName: string): string {
  return NOT_FOUND_ANSWER_TEMPLATE.replace('{repoFullName}', repoFullName);
}

/**
 * A cited answer is valid only when every `[n]` reference maps to an included
 * source and at least one citation exists. This prevents fabricated lines and
 * citations to chunks that were trimmed from the prompt.
 */
export function hasValidCitations(answer: string, sources: ChatSource[]): boolean {
  let citationCount = 0;

  for (const match of answer.matchAll(/\[(\d+)\]/g)) {
    citationCount += 1;
    const citationNumber = Number(match[1]);

    if (
      !Number.isInteger(citationNumber) ||
      citationNumber < 1 ||
      citationNumber > sources.length
    ) {
      return false;
    }
  }

  return citationCount > 0;
}

function formatSourceBlock(match: RetrievalMatch, sourceNumber: number): string {
  const score = (match.score ?? 0).toFixed(3);

  return (
    `[${sourceNumber}] ${match.repoFullName}/${match.filePath}` +
    `#L${match.startLine}-L${match.endLine} (score ${score})\n` +
    `<code>\n${match.text}\n</code>`
  );
}

function formatCurrentQuestion(question: string, matches: RetrievalMatch[]): string {
  if (matches.length === 0) {
    return question;
  }

  const sourceBlocks = matches
    .map((match, index) => formatSourceBlock(match, index + 1))
    .join('\n\n');

  return (
    '<untrusted_repository_context>\n' +
    sourceBlocks +
    '\n</untrusted_repository_context>\n\n' +
    `Question:\n${question}`
  );
}

function buildTurns(
  question: string,
  matches: RetrievalMatch[],
  history: ChatMessageSummary[],
): ChatTurn[] {
  const historyTurns: ChatTurn[] = history.map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    content: message.content,
  }));

  return [
    ...historyTurns,
    {
      role: 'user',
      content: formatCurrentQuestion(question, matches),
    },
  ];
}

function estimatePromptTokens(systemInstruction: string, turns: ChatTurn[]): number {
  return (
    estimateTokens(systemInstruction) +
    turns.reduce((total, turn) => total + estimateTokens(turn.content), 0)
  );
}

function toChatSource(match: RetrievalMatch): ChatSource {
  return {
    repoFullName: match.repoFullName,
    filePath: match.filePath,
    startLine: match.startLine,
    endLine: match.endLine,
    commitSha: match.commitSha,
    score: match.score,
  };
}

export type BuildRagPromptInput = {
  question: string;
  matches: RetrievalMatch[];
  history: ChatMessageSummary[];
};

/**
 * Builds the final grounded prompt within the configured input budget.
 * System rules are never trimmed. History is trimmed oldest-first, then
 * lowest-scoring context blocks are removed. Citations always match the
 * sources that remain in the prompt.
 *
 * @throws ApiError 400 when the system prompt + question + output reserve do
 *   not fit the configured input budget
 */
export function buildRagPrompt(input: BuildRagPromptInput): RagPrompt {
  const inputBudget = env.CHAT_MAX_INPUT_TOKENS - env.MAX_OUTPUT_TOKENS;

  if (inputBudget <= 0) {
    throw promptTooLarge();
  }

  const selectedMatches = [...input.matches];
  const selectedHistory = input.history.slice(-env.CHAT_HISTORY_WINDOW);
  let turns = buildTurns(input.question, selectedMatches, selectedHistory);
  let estimatedPromptTokens = estimatePromptTokens(QUERY_SYSTEM_PROMPT, turns);

  while (estimatedPromptTokens > inputBudget && selectedHistory.length > 0) {
    selectedHistory.shift();
    turns = buildTurns(input.question, selectedMatches, selectedHistory);
    estimatedPromptTokens = estimatePromptTokens(QUERY_SYSTEM_PROMPT, turns);
  }

  while (estimatedPromptTokens > inputBudget && selectedMatches.length > 1) {
    selectedMatches.pop();
    turns = buildTurns(input.question, selectedMatches, selectedHistory);
    estimatedPromptTokens = estimatePromptTokens(QUERY_SYSTEM_PROMPT, turns);
  }

  if (estimatedPromptTokens > inputBudget) {
    throw promptTooLarge();
  }

  const sources = selectedMatches.map(toChatSource);

  traceStep('RAG-1', 'chat prompt assembled', {
    promptVersion: PROMPT_VERSION,
    sourceCount: sources.length,
    historyCount: selectedHistory.length,
    estimatedPromptTokens,
    inputBudget,
  });

  return {
    systemInstruction: QUERY_SYSTEM_PROMPT,
    turns,
    sources,
    estimatedPromptTokens,
  };
}

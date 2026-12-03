import type { PaginationMeta } from '../utils/pagination';

export type ChatMessageRole = 'user' | 'assistant';

export type ChatSource = {
  repoFullName: string;
  filePath: string;
  startLine: number;
  endLine: number;
  commitSha?: string;
  score?: number;
};

export type ChatTokenUsage = {
  promptTokens?: number;
  completionTokens?: number;
};

export type ChatSessionSummary = {
  id: string;
  repoWorkspaceId: string;
  repoSessionName: string;
  isProjectChat: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ChatSessionListResult = {
  items: ChatSessionSummary[];
  pagination: PaginationMeta;
};

export type ChatMessageSummary = {
  id: string;
  role: ChatMessageRole;
  content: string;
  sources?: ChatSource[];
  tokenUsage?: ChatTokenUsage;
  createdAt: Date;
};

export type ChatMessageListResult = {
  items: ChatMessageSummary[];
  pagination: PaginationMeta;
};

export type ChatAnswerResult = {
  answer: string;
  sources: ChatSource[];
  tokenUsage: ChatTokenUsage;
};

export type ProjectChatResult = {
  chat: ChatSessionSummary | null;
  messages: ChatMessageListResult;
};

export type ProjectChatAnswerResult = ChatAnswerResult & {
  chat: ChatSessionSummary;
  userMessage: ChatMessageSummary;
  message: ChatMessageSummary;
};

export type ChatTurn = {
  role: 'user' | 'model';
  content: string;
};

export type RetrievalMatch = ChatSource & {
  text: string;
};

export type RagPrompt = {
  systemInstruction: string;
  turns: ChatTurn[];
  sources: ChatSource[];
  estimatedPromptTokens: number;
};

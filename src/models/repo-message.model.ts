import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export type RepoMessageRole = 'user' | 'assistant';

export interface RepoMessageSource {
  repoFullName: string;
  filePath: string;
  startLine: number;
  endLine: number;
  commitSha?: string;
  score?: number;
}

export interface RepoMessageTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
}

/**
 * One message inside a repo session. Messages are their own collection so a
 * session never grows an unbounded array on a single document.
 */
export interface RepoMessage {
  userId: Types.ObjectId;
  repoSessionId: Types.ObjectId;
  repoWorkspaceId: Types.ObjectId;
  role: RepoMessageRole;
  content: string;
  sources?: RepoMessageSource[];
  tokenUsage?: RepoMessageTokenUsage;
  createdAt: Date;
  updatedAt: Date;
}

export type RepoMessageDocument = HydratedDocument<RepoMessage>;

const messageSourceSchema = new Schema<RepoMessageSource>(
  {
    repoFullName: { type: String, required: true },
    filePath: { type: String, required: true },
    startLine: { type: Number, required: true, min: 1 },
    endLine: { type: Number, required: true, min: 1 },
    commitSha: { type: String },
    score: { type: Number },
  },
  { _id: false },
);

const tokenUsageSchema = new Schema<RepoMessageTokenUsage>(
  {
    promptTokens: { type: Number, min: 0 },
    completionTokens: { type: Number, min: 0 },
  },
  { _id: false },
);

const repoMessageSchema = new Schema<RepoMessage>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    repoSessionId: { type: Schema.Types.ObjectId, ref: 'RepoSession', required: true },
    repoWorkspaceId: { type: Schema.Types.ObjectId, ref: 'RepoWorkspace', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    sources: { type: [messageSourceSchema], default: undefined },
    tokenUsage: { type: tokenUsageSchema, default: undefined },
  },
  { timestamps: true, collection: 'repo_messages' },
);

repoMessageSchema.index({ repoSessionId: 1, createdAt: 1 });
repoMessageSchema.index({ repoWorkspaceId: 1, userId: 1 });
repoMessageSchema.index({ userId: 1, createdAt: -1 });

export const RepoMessageModel = model<RepoMessage>('RepoMessage', repoMessageSchema);

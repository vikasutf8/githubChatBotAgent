import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { RepoWorkspaceStatus } from '../types/repo.types';

/**
 * A connected GitHub repository workspace owned by one user.
 * Holds repository identity, the generated crypto id, the per-repo Pinecone
 * index name, and the sync state. Repo sessions reference this document; this
 * document never stores unbounded arrays of sessions or messages.
 */
export interface RepoWorkspace {
  userId: Types.ObjectId;
  repoCryptoId: string;
  repoFullName: string;
  repoUrl: string;
  defaultBranch: string;
  pineconeIndexName?: string;
  status: RepoWorkspaceStatus;
  commitSha?: string;
  fileCount: number;
  chunkCount: number;
  lastSyncedAt?: Date;
  lastError?: string;
  syncLockedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type RepoWorkspaceDocument = HydratedDocument<RepoWorkspace>;

const repoWorkspaceSchema = new Schema<RepoWorkspace>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    repoCryptoId: { type: String, required: true },
    repoFullName: { type: String, required: true, trim: true },
    repoUrl: { type: String, required: true, trim: true },
    defaultBranch: { type: String, required: true, trim: true },
    pineconeIndexName: { type: String, trim: true },
    status: {
      type: String,
      enum: ['pending', 'syncing', 'ready', 'failed'],
      default: 'pending',
      required: true,
    },
    commitSha: { type: String, trim: true },
    fileCount: { type: Number, default: 0, min: 0, required: true },
    chunkCount: { type: Number, default: 0, min: 0, required: true },
    lastSyncedAt: { type: Date },
    lastError: { type: String, maxlength: 500 },
    syncLockedAt: { type: Date },
  },
  { timestamps: true, collection: 'repo_workspaces' },
);

repoWorkspaceSchema.index({ userId: 1, repoFullName: 1 }, { unique: true });
repoWorkspaceSchema.index({ repoCryptoId: 1 }, { unique: true });
repoWorkspaceSchema.index({ userId: 1, createdAt: -1 });

export const RepoWorkspaceModel = model<RepoWorkspace>('RepoWorkspace', repoWorkspaceSchema);

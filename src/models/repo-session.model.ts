import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/**
 * A chat session for one repository workspace. Sessions are normalized:
 * messages live in the repo_messages collection and reference this document.
 * `isProjectChat` marks the automatic chat used by the repo-scoped project
 * chat API; legacy manually-created sessions remain distinct.
 */
export interface RepoSession {
  userId: Types.ObjectId;
  repoWorkspaceId: Types.ObjectId;
  repoSessionName: string;
  isProjectChat: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type RepoSessionDocument = HydratedDocument<RepoSession>;

const repoSessionSchema = new Schema<RepoSession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    repoWorkspaceId: { type: Schema.Types.ObjectId, ref: 'RepoWorkspace', required: true },
    repoSessionName: { type: String, required: true, trim: true, maxlength: 120 },
    isProjectChat: { type: Boolean, default: false, required: true },
  },
  { timestamps: true, collection: 'repo_sessions' },
);

repoSessionSchema.index({ userId: 1, repoWorkspaceId: 1, updatedAt: -1 });
repoSessionSchema.index({ repoWorkspaceId: 1 });
// Exactly one automatic project chat per repository; legacy sessions are not
// covered by the partial filter and remain readable.
repoSessionSchema.index(
  { userId: 1, repoWorkspaceId: 1 },
  { unique: true, partialFilterExpression: { isProjectChat: true } },
);

export const RepoSessionModel = model<RepoSession>('RepoSession', repoSessionSchema);

export type RepoWorkspaceStatus = 'pending' | 'syncing' | 'ready' | 'failed';

export type GitHubRepositoryMetadata = {
  repoFullName: string;
  defaultBranch: string;
  sizeKb: number;
};

export type ConnectRepoInput = {
  userId: string;
  repoUrl: string;
};

/**
 * API-facing view of a repo workspace. Kept separate from the Mongoose
 * document so controllers never return database internals.
 */
export type RepoWorkspaceSummary = {
  id: string;
  repoCryptoId: string;
  repoFullName: string;
  repoUrl: string;
  defaultBranch: string;
  pineconeIndexName: string;
  status: RepoWorkspaceStatus;
  commitSha?: string;
  fileCount: number;
  chunkCount: number;
  lastSyncedAt?: Date;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
};

export type RepoWorkspaceListResult = {
  items: RepoWorkspaceSummary[];
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
};

export type IndexingResult = {
  commitSha: string;
  fileCount: number;
  chunkCount: number;
};

export type SourceFileMetadata = {
  relativePath: string;
  content: string;
  language: string;
};

export type LoadedSourceFiles = {
  files: SourceFileMetadata[];
  skippedFileCount: number;
};

export type CodeChunk = {
  chunkIndex: number;
  text: string;
  contentHash: string;
  startLine: number;
  endLine: number;
};

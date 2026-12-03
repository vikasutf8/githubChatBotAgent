import { execFile } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from '../utils/api-error';
import { traceDetail, traceStep } from '../utils/trace';

const REPOSITORY_DIRECTORY_PREFIX = 'repo-';
const MAX_GIT_OUTPUT_BYTES = 10 * 1024 * 1024;

function gitFailure(): ApiError {
  return new ApiError(HTTP_STATUS.BAD_GATEWAY, ERROR_CODES.GITHUB_ERROR, MESSAGES.GITHUB_ERROR);
}

function resolveWorkspaceBaseDirectory(): string {
  const configuredDirectory = env.WORKSPACE_BASE_DIR.trim();

  if (configuredDirectory !== '') {
    return path.resolve(configuredDirectory);
  }

  return path.join(os.tmpdir(), 'chat-with-github-workspaces');
}

function sanitizeRepoCryptoId(repoCryptoId: string): string {
  return repoCryptoId.replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Absolute path for a workspace's cloned repository directory.
 * The crypto id is sanitized so the path can never escape the base directory.
 */
export function getRepositoryDirectory(repoCryptoId: string): string {
  return path.join(resolveWorkspaceBaseDirectory(), `${REPOSITORY_DIRECTORY_PREFIX}${sanitizeRepoCryptoId(repoCryptoId)}`);
}

/**
 * Creates an empty directory for the clone. Any leftover directory from a
 * previous failed attempt is removed first so `git clone` never nests.
 */
export async function createRepositoryDirectory(repoCryptoId: string): Promise<string> {
  const repositoryDirectory = getRepositoryDirectory(repoCryptoId);

  await mkdir(path.dirname(repositoryDirectory), { recursive: true });
  await rm(repositoryDirectory, { recursive: true, force: true });
  await mkdir(repositoryDirectory, { recursive: true });

  traceDetail('CLONE-0', 'clone directory prepared', { repoCryptoId });
  return repositoryDirectory;
}

function runGit(args: string[], timeoutMs: number): Promise<string> {
  const gitEnvironment: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
  };

  if (env.GITHUB_TOKEN !== '') {
    // Passing the token through git config env keeps it out of process
    // arguments while still authenticating private repository clones.
    gitEnvironment.GIT_CONFIG_COUNT = '1';
    gitEnvironment.GIT_CONFIG_KEY_0 = 'http.extraheader';
    gitEnvironment.GIT_CONFIG_VALUE_0 = `Authorization: Bearer ${env.GITHUB_TOKEN}`;
  }

  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        timeout: timeoutMs,
        maxBuffer: MAX_GIT_OUTPUT_BYTES,
        env: gitEnvironment,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(stdout);
      },
    );
  });
}

/**
 * Shallow-clones the default branch into the workspace directory.
 * The token, if configured, is injected via git config env rather than the URL
 * so it cannot leak in logs or process listings.
 *
 * @throws ApiError 502 when git fails or the clone times out
 */
export async function cloneRepository(repoUrl: string, targetDirectory: string): Promise<void> {
  const startedAt = Date.now();

  traceStep('CLONE-1', 'git clone started', { repoUrl });

  try {
    await runGit(
      [
        'clone',
        '--depth',
        '1',
        '--single-branch',
        '--no-tags',
        '--quiet',
        `${repoUrl}.git`,
        targetDirectory,
      ],
      env.GITHUB_CLONE_TIMEOUT_MS,
    );
  } catch (error) {
    logger.warn(
      {
        errorName: error instanceof Error ? error.name : 'UnknownError',
        durationMs: Date.now() - startedAt,
      },
      'Repository clone failed',
    );
    throw gitFailure();
  }

  const durationMs = Date.now() - startedAt;
  logger.info({ durationMs }, 'Repository clone finished');
  traceStep('CLONE-2', 'git clone finished', { durationMs });
}

/**
 * Reads the commit SHA of the cloned HEAD so every vector can be traced back
 * to an exact repository snapshot.
 *
 * @throws ApiError 502 when the SHA cannot be read
 */
export async function resolveHeadCommitSha(repositoryDirectory: string): Promise<string> {
  traceStep('CLONE-3', 'reading cloned commit SHA');

  try {
    const commitSha = await runGit(
      ['-C', repositoryDirectory, 'rev-parse', 'HEAD'],
      env.GITHUB_CLONE_TIMEOUT_MS,
    );

    traceStep('CLONE-4', 'commit SHA resolved', { commitSha: commitSha.trim() });
    return commitSha.trim();
  } catch (error) {
    logger.warn(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'Reading cloned commit SHA failed',
    );
    throw gitFailure();
  }
}

/**
 * Best-effort workspace cleanup. Cleanup failures are logged but never fail
 * the sync or delete request they belong to.
 */
export async function removeRepositoryDirectory(repoCryptoId: string): Promise<void> {
  try {
    await rm(getRepositoryDirectory(repoCryptoId), { recursive: true, force: true });
    traceDetail('CLONE-5', 'clone directory removed', { repoCryptoId });
  } catch (error) {
    logger.warn(
      { repoCryptoId, errorName: error instanceof Error ? error.name : 'UnknownError' },
      'Repository workspace cleanup failed',
    );
  }
}

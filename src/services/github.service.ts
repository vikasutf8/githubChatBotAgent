import { logger } from '../config/logger';
import { env } from '../config/env';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import type { GitHubRepositoryMetadata } from '../types/repo.types';
import { ApiError } from '../utils/api-error';
import { retryWithBackoff } from '../utils/retry';
import { traceDetail, traceStep } from '../utils/trace';

const GITHUB_API_VERSION = '2022-11-28';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function githubFailure(): ApiError {
  return new ApiError(HTTP_STATUS.BAD_GATEWAY, ERROR_CODES.GITHUB_ERROR, MESSAGES.GITHUB_ERROR);
}

function mapGitHubFailure(response: Response): ApiError {
  if (response.status === 404) {
    return new ApiError(
      HTTP_STATUS.NOT_FOUND,
      ERROR_CODES.REPO_NOT_FOUND,
      MESSAGES.REPO_NOT_FOUND,
    );
  }

  if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
    return new ApiError(
      HTTP_STATUS.TOO_MANY_REQUESTS,
      ERROR_CODES.RATE_LIMITED,
      MESSAGES.RATE_LIMITED,
    );
  }

  return githubFailure();
}

/**
 * Loads repository metadata from the GitHub REST API using the server token.
 * GET is idempotent, so transient 5xx/429 responses are retried with backoff.
 *
 * @throws ApiError 404 for missing/private repos, 429 when rate limited,
 *   502 for other GitHub failures
 */
export async function fetchRepositoryMetadata(
  repoFullName: string,
): Promise<GitHubRepositoryMetadata> {
  const apiBaseUrl = env.GITHUB_API_BASE_URL.replace(/\/+$/, '');
  const requestUrl = `${apiBaseUrl}/repos/${repoFullName}`;

  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': GITHUB_API_VERSION,
    'user-agent': 'chat-with-github',
  };

  if (env.GITHUB_TOKEN !== '') {
    headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  }

  traceStep('GH-1', 'fetching GitHub repository metadata', { repoFullName });

  return retryWithBackoff(
    async () => {
      traceDetail('GH-2', 'GitHub API request sent', { repoFullName });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), env.GITHUB_API_TIMEOUT_MS);

      try {
        const response = await fetch(requestUrl, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });

        traceDetail('GH-3', 'GitHub API response received', {
          repoFullName,
          statusCode: response.status,
        });

        if (!response.ok) {
          throw mapGitHubFailure(response);
        }

        const payload: unknown = await response.json();
        const record = asRecord(payload);

        if (record === null) {
          throw githubFailure();
        }

        const { full_name: fullName, default_branch: defaultBranch } = record;
        const sizeKb = record.size;

        if (
          typeof fullName !== 'string' ||
          typeof defaultBranch !== 'string' ||
          typeof sizeKb !== 'number'
        ) {
          throw githubFailure();
        }

        traceStep('GH-4', 'GitHub repository metadata loaded', {
          repoFullName: fullName.toLowerCase(),
          defaultBranch,
          sizeKb,
        });

        return {
          repoFullName: fullName.toLowerCase(),
          defaultBranch,
          sizeKb,
        };
      } catch (error) {
        if (error instanceof ApiError) {
          throw error;
        }

        logger.warn(
          { repoFullName, errorName: error instanceof Error ? error.name : 'UnknownError' },
          'GitHub repository lookup failed',
        );
        throw githubFailure();
      } finally {
        clearTimeout(timeout);
      }
    },
    { attempts: 3 },
  );
}

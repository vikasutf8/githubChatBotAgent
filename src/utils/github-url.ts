import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from './api-error';

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
const OWNER_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const REPO_PATTERN = /^[a-z0-9._-]{1,100}$/;

export type ParsedGitHubRepo = {
  owner: string;
  repo: string;
  fullName: string;
  canonicalUrl: string;
};

function invalidRepoUrl(): ApiError {
  return new ApiError(HTTP_STATUS.BAD_REQUEST, ERROR_CODES.INVALID_REPO_URL, MESSAGES.INVALID_REPO_URL);
}

function stripGitSuffix(value: string): string {
  return value.endsWith('.git') ? value.slice(0, -4) : value;
}

/**
 * Accepts `owner/repo` shorthand or a github.com repository URL and returns a
 * normalized, lowercase `owner/repo` identity plus the canonical https URL.
 * Throws a 400 ApiError for any other host or path shape.
 */
export function parseGitHubRepoInput(input: string): ParsedGitHubRepo {
  const trimmedInput = input.trim();

  if (trimmedInput === '') {
    throw invalidRepoUrl();
  }

  let owner: string;
  let repo: string;

  if (/^https?:\/\//i.test(trimmedInput)) {
    let parsedUrl: URL;

    try {
      parsedUrl = new URL(trimmedInput);
    } catch {
      throw invalidRepoUrl();
    }

    if (!GITHUB_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
      throw invalidRepoUrl();
    }

    const pathSegments = parsedUrl.pathname
      .split('/')
      .map((segment) => segment.trim())
      .filter((segment) => segment !== '');

    if (pathSegments.length !== 2) {
      throw invalidRepoUrl();
    }

    owner = pathSegments[0] ?? '';
    repo = stripGitSuffix(pathSegments[1] ?? '');
  } else {
    const pathSegments = trimmedInput.split('/');

    if (pathSegments.length !== 2) {
      throw invalidRepoUrl();
    }

    owner = pathSegments[0]?.trim() ?? '';
    repo = stripGitSuffix(pathSegments[1]?.trim() ?? '');
  }

  owner = owner.toLowerCase();
  repo = repo.toLowerCase();

  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo) || repo === '.' || repo === '..') {
    throw invalidRepoUrl();
  }

  const fullName = `${owner}/${repo}`;

  return {
    owner,
    repo,
    fullName,
    canonicalUrl: `https://github.com/${fullName}`,
  };
}

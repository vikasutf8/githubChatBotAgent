import { ApiError } from './api-error';

export type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry?: (error: unknown) => boolean;
};

function readStatusCode(error: unknown): number | undefined {
  if (error instanceof ApiError) {
    return error.statusCode;
  }

  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
  }

  return undefined;
}

function defaultShouldRetry(error: unknown): boolean {
  const statusCode = readStatusCode(error);

  if (statusCode === undefined) {
    // Unknown provider/network errors are treated as transient.
    return true;
  }

  return statusCode === 429 || statusCode >= 500;
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

/**
 * Runs an idempotent operation with exponential backoff.
 * Only 429/5xx and unknown network-style failures are retried; client and
 * configuration errors fail fast so callers get an accurate response.
 */
export async function retryWithBackoff<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 5000;
  const shouldRetry = options.shouldRetry ?? defaultShouldRetry;

  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;

      if (attempt === attempts || !shouldRetry(error)) {
        throw error;
      }

      const delayMs = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      const jitteredDelayMs = Math.round(delayMs * (0.5 + Math.random() * 0.5));
      await sleep(jitteredDelayMs);
    }
  }

  throw lastError;
}

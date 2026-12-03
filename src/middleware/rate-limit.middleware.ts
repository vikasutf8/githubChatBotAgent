import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';
import { env } from '../config/env';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from '../utils/api-error';

/**
 * Builds a limiter that rejects over-limit requests through the central error
 * middleware. The in-memory store is per-process; a Redis store is planned so
 * limits stay shared across instances.
 */
function createRateLimiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(
        new ApiError(
          HTTP_STATUS.TOO_MANY_REQUESTS,
          ERROR_CODES.RATE_LIMITED,
          MESSAGES.RATE_LIMITED,
        ),
      );
    },
  });
}

export const globalRateLimiter: RequestHandler = createRateLimiter(
  env.RATE_LIMIT_WINDOW_MS,
  env.RATE_LIMIT_MAX,
);

// Auth endpoints are limited separately because signup/signin are brute-force
// targets and should not consume the general API budget.
export const authRateLimiter: RequestHandler = createRateLimiter(
  env.AUTH_RATE_LIMIT_WINDOW_MS,
  env.AUTH_RATE_LIMIT_MAX,
);

// Repository connect/sync triggers embedding work, so they get their own
// tighter budget instead of consuming the general API allowance.
export const aiRateLimiter: RequestHandler = createRateLimiter(
  env.RATE_LIMIT_WINDOW_MS,
  env.AI_RATE_LIMIT_MAX,
);

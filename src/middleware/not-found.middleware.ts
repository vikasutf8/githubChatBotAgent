import type { RequestHandler } from 'express';
import { ERROR_CODES, HTTP_STATUS } from '../constants';
import { ApiError } from '../utils/api-error';

/**
 * Forwards unknown routes to the central error middleware as a 404.
 */
export const notFoundMiddleware: RequestHandler = (req, _res, next) => {
  next(
    new ApiError(
      HTTP_STATUS.NOT_FOUND,
      ERROR_CODES.NOT_FOUND,
      `Route not found: ${req.method} ${req.originalUrl}`,
    ),
  );
};

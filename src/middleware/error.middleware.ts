import type { ErrorRequestHandler } from 'express';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from '../utils/api-error';
import { sendError } from '../utils/api-response';
import { traceStep } from '../utils/trace';

function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  return (error as { code?: number }).code === 11000;
}

/**
 * Single exit point for request failures.
 * Logs the full error with the request id, then responds with a safe envelope:
 * never stack traces or provider internals in production.
 */
export const errorMiddleware: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId = req.requestId;

  if (error instanceof ApiError) {
    traceStep('E', 'request failed', {
      requestId,
      statusCode: error.statusCode,
      errorCode: error.code,
    });
    logger.error(
      {
        err: error,
        requestId,
        statusCode: error.statusCode,
        errorCode: error.code,
      },
      'request failed',
    );

    sendError(res, error.statusCode, error.code, error.message, error.details, requestId);
    return;
  }

  if (isDuplicateKeyError(error)) {
    traceStep('E', 'duplicate key violation', {
      requestId,
      statusCode: HTTP_STATUS.CONFLICT,
      errorCode: ERROR_CODES.CONFLICT,
    });
    logger.error({ err: error, requestId }, 'duplicate key violation');
    sendError(
      res,
      HTTP_STATUS.CONFLICT,
      ERROR_CODES.CONFLICT,
      MESSAGES.EMAIL_ALREADY_EXISTS,
      undefined,
      requestId,
    );
    return;
  }

  traceStep('E', 'unhandled error', {
    requestId,
    statusCode: HTTP_STATUS.INTERNAL_SERVER_ERROR,
    errorCode: ERROR_CODES.INTERNAL_ERROR,
  });
  logger.error({ err: error, requestId }, 'unhandled error');

  const message =
    env.NODE_ENV === 'production'
      ? MESSAGES.INTERNAL_ERROR
      : error instanceof Error
        ? error.message
        : MESSAGES.INTERNAL_ERROR;

  sendError(
    res,
    HTTP_STATUS.INTERNAL_SERVER_ERROR,
    ERROR_CODES.INTERNAL_ERROR,
    message,
    undefined,
    requestId,
  );
};

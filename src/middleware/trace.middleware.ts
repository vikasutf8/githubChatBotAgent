import type { RequestHandler } from 'express';
import { traceStep } from '../utils/trace';

/**
 * Emits the outer request trace: `[A]` when the request arrives and `[Z]` when
 * the response finishes. Keeping this middleware small avoids the header-heavy
 * default HTTP logger output while still correlating every step by request id.
 */
export const requestTraceMiddleware: RequestHandler = (req, res, next) => {
  const startedAt = Date.now();

  traceStep('A', `${req.method} ${req.originalUrl} received`, {
    requestId: req.requestId,
  });

  res.on('finish', () => {
    traceStep('Z', `${req.method} ${req.originalUrl} completed status=${res.statusCode}`, {
      requestId: req.requestId,
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
      ...(req.user !== undefined ? { userId: req.user.id } : {}),
    });
  });

  next();
};

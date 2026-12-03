import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Ensures every request has a request id for logs and error responses.
 * Reuses an incoming `x-request-id` so traces survive a proxy hop.
 */
export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const incomingRequestId = req.header(REQUEST_ID_HEADER)?.trim();
  const requestId =
    incomingRequestId !== undefined && incomingRequestId !== '' ? incomingRequestId : randomUUID();

  req.requestId = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);
  next();
};

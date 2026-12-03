import type { Response } from 'express';
import type { ErrorCode } from '../constants';

export type ApiSuccessEnvelope<TData> = {
  success: true;
  data: TData;
};

export type ApiErrorEnvelope = {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId?: string;
  };
};

/**
 * Sends the standard success envelope: { success: true, data }.
 * Keeping one shape keeps clients and Swagger examples consistent.
 */
export function sendSuccess<TData>(
  res: Response,
  data: TData,
  statusCode = 200,
): Response<ApiSuccessEnvelope<TData>> {
  return res.status(statusCode).json({ success: true, data });
}

/**
 * Sends the standard error envelope: { success: false, error }.
 * Returns only safe fields: code, message, optional details, and request id.
 */
export function sendError(
  res: Response,
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: unknown,
  requestId?: string,
): Response<ApiErrorEnvelope> {
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      ...(requestId !== undefined ? { requestId } : {}),
    },
  });
}

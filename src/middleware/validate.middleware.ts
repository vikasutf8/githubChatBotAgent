import type { RequestHandler } from 'express';
import { ZodError, type ZodTypeAny } from 'zod';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { ApiError } from '../utils/api-error';
import { traceStep } from '../utils/trace';

export type RequestValidationSchemas = {
  body?: ZodTypeAny;
  params?: ZodTypeAny;
  query?: ZodTypeAny;
};

/**
 * Validates and replaces request body/params/query with parsed Zod output.
 * Unknown keys are rejected by the schemas, and failures become a 400
 * ApiError with field-level details for the client.
 */
export function validateRequest(schemas: RequestValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    try {
      if (schemas.body !== undefined) {
        req.body = schemas.body.parse(req.body);
      }

      if (schemas.params !== undefined) {
        req.params = schemas.params.parse(req.params) as typeof req.params;
      }

      if (schemas.query !== undefined) {
        req.query = schemas.query.parse(req.query) as typeof req.query;
      }

      traceStep('V', 'request validated', {
        requestId: req.requestId,
        hasBody: schemas.body !== undefined,
        hasParams: schemas.params !== undefined,
        hasQuery: schemas.query !== undefined,
      });
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        }));

        traceStep('V-ERR', 'request validation failed', {
          requestId: req.requestId,
          fieldPaths: details.map((detail) => detail.path),
        });

        next(
          new ApiError(
            HTTP_STATUS.BAD_REQUEST,
            ERROR_CODES.VALIDATION_ERROR,
            MESSAGES.VALIDATION_FAILED,
            details,
          ),
        );
        return;
      }

      next(error);
    }
  };
}

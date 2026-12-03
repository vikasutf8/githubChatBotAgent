import { randomUUID } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import type { AuthenticatedUser } from '../types/auth.types';
import { ApiError } from './api-error';

type TokenSubject = {
  id: string;
  email: string;
};

/**
 * Signs a short-lived access token for the given user.
 * A unique `jti` is included so signout can denylist exactly this token.
 */
export function signAccessToken(subject: TokenSubject): string {
  const options: SignOptions = {
    subject: subject.id,
    jwtid: randomUUID(),
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  };

  return jwt.sign({ email: subject.email }, env.JWT_ACCESS_SECRET, options);
}

/**
 * Verifies an access token and returns its typed identity fields.
 * Throws ApiError 401 for malformed, invalid, or expired tokens so callers
 * never have to inspect raw JWT errors.
 */
export function verifyAccessToken(accessToken: string): AuthenticatedUser {
  try {
    const decoded = jwt.verify(accessToken, env.JWT_ACCESS_SECRET);

    if (
      typeof decoded === 'string' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.jti !== 'string' ||
      typeof decoded.exp !== 'number'
    ) {
      throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.TOKEN_INVALID, MESSAGES.TOKEN_INVALID);
    }

    return {
      id: decoded.sub,
      email: decoded.email,
      jti: decoded.jti,
      tokenExpiresAt: decoded.exp,
    };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (error instanceof jwt.TokenExpiredError) {
      throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.TOKEN_EXPIRED, MESSAGES.TOKEN_EXPIRED);
    }

    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.TOKEN_INVALID, MESSAGES.TOKEN_INVALID);
  }
}

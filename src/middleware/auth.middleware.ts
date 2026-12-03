import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { isAccessTokenRevoked } from '../services/token.service';
import { ApiError } from '../utils/api-error';
import { asyncHandler } from '../utils/async-handler';
import { verifyAccessToken } from '../utils/jwt';
import { traceStep } from '../utils/trace';

const BEARER_PREFIX = 'Bearer ';

/**
 * Requires a valid `Authorization: Bearer <jwt>` header.
 * Verifies the signature and expiry, rejects revoked tokens via the Redis
 * denylist, then attaches the authenticated user to the request.
 */
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const authorizationHeader = req.header('authorization');

  if (authorizationHeader === undefined || !authorizationHeader.startsWith(BEARER_PREFIX)) {
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.AUTH_REQUIRED, MESSAGES.AUTH_REQUIRED);
  }

  const accessToken = authorizationHeader.slice(BEARER_PREFIX.length).trim();

  if (accessToken === '') {
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.AUTH_REQUIRED, MESSAGES.AUTH_REQUIRED);
  }

  const authenticatedUser = verifyAccessToken(accessToken);

  if (await isAccessTokenRevoked(authenticatedUser.jti)) {
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.TOKEN_REVOKED, MESSAGES.TOKEN_REVOKED);
  }

  req.user = authenticatedUser;
  traceStep('AUTH', 'access token verified', {
    requestId: req.requestId,
    userId: authenticatedUser.id,
  });
  next();
});

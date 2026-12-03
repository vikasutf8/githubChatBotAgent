import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import * as authService from '../services/auth.service';
import type { SignInBody, SignUpBody } from '../validation/auth.validation';
import { ApiError } from '../utils/api-error';
import { sendSuccess } from '../utils/api-response';
import { asyncHandler } from '../utils/async-handler';

/**
 * POST /auth/signup — creates an account and returns user + access token.
 */
export const signUp = asyncHandler(async (req, res) => {
  const result = await authService.signUp(req.body as SignUpBody);
  sendSuccess(res, result, HTTP_STATUS.CREATED);
});

/**
 * POST /auth/signin — authenticates credentials and returns user + access token.
 */
export const signIn = asyncHandler(async (req, res) => {
  const result = await authService.signIn(req.body as SignInBody);
  sendSuccess(res, result);
});

/**
 * POST /auth/signout — revokes the current access token via the Redis denylist.
 */
export const signOut = asyncHandler(async (req, res) => {
  if (req.user === undefined) {
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, ERROR_CODES.AUTH_REQUIRED, MESSAGES.AUTH_REQUIRED);
  }

  await authService.signOut(req.user);

  sendSuccess(res, { message: MESSAGES.SIGNED_OUT });
});

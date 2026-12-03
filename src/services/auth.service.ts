import bcrypt from 'bcrypt';
import { env } from '../config/env';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import { UserModel, type UserDocument } from '../models/user.model';
import type {
  AuthResult,
  AuthenticatedUser,
  SignInInput,
  SignUpInput,
  UserProfile,
} from '../types/auth.types';
import { ApiError } from '../utils/api-error';
import { signAccessToken } from '../utils/jwt';
import { traceStep } from '../utils/trace';
import { revokeAccessToken } from './token.service';

function toUserProfile(user: UserDocument): UserProfile {
  return {
    id: user._id.toString(),
    email: user.email,
    ...(user.name !== undefined ? { name: user.name } : {}),
    createdAt: user.createdAt,
  };
}

function buildAuthResult(user: UserDocument): AuthResult {
  return {
    user: toUserProfile(user),
    accessToken: signAccessToken({ id: user._id.toString(), email: user.email }),
    tokenType: 'Bearer',
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  return (error as { code?: number }).code === 11000;
}

async function findUserByEmail(email: string): Promise<UserDocument | null> {
  return UserModel.findOne({ email }).select('+passwordHash').exec();
}

/**
 * Creates a user, hashes the password, and returns a profile plus an access
 * token. Relies on the unique email index and maps duplicate-key errors to a
 * 409 so concurrent signups cannot create two accounts.
 *
 * @throws ApiError 409 when the email is already registered
 */
export async function signUp(input: SignUpInput): Promise<AuthResult> {
  traceStep('SIGNUP-1', 'hashing password');
  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);
  traceStep('SIGNUP-2', 'password hashed');

  try {
    const user = await UserModel.create({
      email: input.email,
      passwordHash,
      ...(input.name !== undefined ? { name: input.name } : {}),
    });

    traceStep('SIGNUP-3', 'user created', { userId: user._id.toString() });

    const authResult = buildAuthResult(user);
    traceStep('SIGNUP-4', 'access token issued');
    return authResult;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      traceStep('SIGNUP-ERR', 'email already exists');
      throw new ApiError(
        HTTP_STATUS.CONFLICT,
        ERROR_CODES.EMAIL_ALREADY_EXISTS,
        MESSAGES.EMAIL_ALREADY_EXISTS,
      );
    }

    throw error;
  }
}

/**
 * Verifies email and password and returns a fresh access token.
 * When the email is unknown we still perform a bcrypt hash so response timing
 * does not reveal which emails exist.
 *
 * @throws ApiError 401 for an unknown email or wrong password
 */
export async function signIn(input: SignInInput): Promise<AuthResult> {
  traceStep('SIGNIN-1', 'looking up user');
  const user = await findUserByEmail(input.email);

  if (!user) {
    traceStep('SIGNIN-2', 'user not found; running timing-safe hash');
    await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);
    throw new ApiError(
      HTTP_STATUS.UNAUTHORIZED,
      ERROR_CODES.INVALID_CREDENTIALS,
      MESSAGES.INVALID_CREDENTIALS,
    );
  }

  traceStep('SIGNIN-2', 'user found');
  const isPasswordValid = await bcrypt.compare(input.password, user.passwordHash);

  if (!isPasswordValid) {
    traceStep('SIGNIN-3', 'password mismatch');
    throw new ApiError(
      HTTP_STATUS.UNAUTHORIZED,
      ERROR_CODES.INVALID_CREDENTIALS,
      MESSAGES.INVALID_CREDENTIALS,
    );
  }

  traceStep('SIGNIN-3', 'password verified');
  const authResult = buildAuthResult(user);
  traceStep('SIGNIN-4', 'access token issued', { userId: user._id.toString() });
  return authResult;
}

/**
 * Revokes the caller's current access token until its natural expiry.
 * Only this token is affected; other sessions stay signed in.
 */
export async function signOut(authenticatedUser: AuthenticatedUser): Promise<void> {
  const remainingLifetimeSeconds =
    authenticatedUser.tokenExpiresAt - Math.floor(Date.now() / 1000);

  traceStep('SIGNOUT-1', 'revoking access token', { userId: authenticatedUser.id });
  await revokeAccessToken(authenticatedUser.jti, remainingLifetimeSeconds);
  traceStep('SIGNOUT-2', 'access token revoked', { userId: authenticatedUser.id });
}

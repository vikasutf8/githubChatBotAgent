import { redisClient } from '../config/redis';
import { buildAccessTokenDenylistKey } from '../constants/redis-keys';

/**
 * Stores an access token id in the Redis denylist for the remaining token
 * lifetime. Signout uses this because the API issues stateless JWTs.
 */
export async function revokeAccessToken(tokenId: string, ttlSeconds: number): Promise<void> {
  if (ttlSeconds <= 0) {
    return;
  }

  await redisClient.set(buildAccessTokenDenylistKey(tokenId), '1', { EX: ttlSeconds });
}

/**
 * Returns true when the token id was revoked by signout and has not expired
 * yet. Redis errors are allowed to bubble up so authentication fails closed.
 */
export async function isAccessTokenRevoked(tokenId: string): Promise<boolean> {
  const denylistedToken = await redisClient.get(buildAccessTokenDenylistKey(tokenId));
  return denylistedToken !== null;
}

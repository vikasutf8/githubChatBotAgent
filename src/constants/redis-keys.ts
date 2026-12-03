export const REDIS_KEY_PREFIXES = {
  ACCESS_TOKEN_DENYLIST: 'auth:access-token:denylist:',
} as const;

/**
 * Builds the Redis key used to denylist a revoked access token.
 * Kept in constants so revocation and verification always use one format.
 */
export function buildAccessTokenDenylistKey(tokenId: string): string {
  return `${REDIS_KEY_PREFIXES.ACCESS_TOKEN_DENYLIST}${tokenId}`;
}

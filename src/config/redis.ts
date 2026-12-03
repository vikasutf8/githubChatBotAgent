import { createClient } from 'redis';
import { env } from './env';
import { logger } from './logger';

// Redis is disposable infrastructure: token denylist today, cache and shared
// rate-limit store later. The client is created once and reused.
export const redisClient = createClient({
  url: env.REDIS_URL,
  socket: {
    connectTimeout: env.REDIS_CONNECT_TIMEOUT_MS,
    reconnectStrategy: (retryCount) => Math.min(retryCount * 100, 3000),
  },
});

redisClient.on('error', (error: unknown) => {
  logger.error({ err: error }, 'redis client error');
});

/**
 * Connects the shared Redis client before the API starts accepting traffic.
 */
export async function connectRedis(): Promise<void> {
  if (redisClient.isOpen) {
    return;
  }
  await redisClient.connect();
  logger.info('redis connected');
}

/**
 * Gracefully closes the Redis connection during shutdown.
 */
export async function disconnectRedis(): Promise<void> {
  if (!redisClient.isOpen) {
    return;
  }
  await redisClient.quit();
  logger.info('redis disconnected');
}

import mongoose from 'mongoose';
import { env } from './env';
import { logger } from './logger';

/**
 * Opens the MongoDB connection using the configured server selection timeout.
 * Throws when the database cannot be reached so startup fails loudly.
 */
export async function connectDatabase(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
  });
  logger.info('mongodb connected');
}

/**
 * Closes the MongoDB connection during graceful shutdown.
 */
export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  logger.info('mongodb disconnected');
}

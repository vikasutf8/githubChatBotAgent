import type { Server } from 'node:http';
import { app } from './app';
import { connectDatabase, disconnectDatabase } from './config/db';
import { env } from './config/env';
import { logFilePath, logger } from './config/logger';
import { connectRedis, disconnectRedis } from './config/redis';

/**
 * Closes the HTTP server and dependencies on SIGINT/SIGTERM.
 * A 10-second guard prevents a hung shutdown from keeping the process alive.
 */
function registerShutdownHandlers(server: Server): void {
  let isShuttingDown = false;

  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) {
      return;
    }

    isShuttingDown = true;
    logger.info({ signal }, 'graceful shutdown started');

    const forceExitTimeout = setTimeout(() => {
      logger.error('graceful shutdown timed out');
      process.exit(1);
    }, 10000);
    forceExitTimeout.unref();

    server.close((closeError) => {
      void (async () => {
        try {
          await disconnectRedis();
          await disconnectDatabase();
        } catch (error) {
          logger.error({ err: error }, 'error while closing dependencies');
        } finally {
          clearTimeout(forceExitTimeout);
          process.exit(closeError !== undefined ? 1 : 0);
        }
      })();
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

/**
 * Connects dependencies first, then accepts traffic so no request hits an
 * uninitialised MongoDB or Redis client.
 */
async function bootstrap(): Promise<void> {
  await connectDatabase();
  await connectRedis();

  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        environment: env.NODE_ENV,
        apiPrefix: env.API_PREFIX,
        logFile: logFilePath ?? '(stdout only)',
      },
      'api listening',
    );
  });

  registerShutdownHandlers(server);
}

void bootstrap().catch((error: unknown) => {
  logger.error({ err: error }, 'failed to start api');
  process.exit(1);
});

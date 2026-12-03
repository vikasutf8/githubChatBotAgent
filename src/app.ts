import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { openApiDocument } from './docs/openapi';
import { errorMiddleware } from './middleware/error.middleware';
import { notFoundMiddleware } from './middleware/not-found.middleware';
import { globalRateLimiter } from './middleware/rate-limit.middleware';
import { requestIdMiddleware } from './middleware/request-id.middleware';
import { requestTraceMiddleware } from './middleware/trace.middleware';
import { apiRouter } from './routes';
import { healthRouter } from './routes/health.routes';

/**
 * Builds the Express app: observability, security, docs, routes, and error
 * handling. No listen/connect calls happen here so the app stays testable and
 * `server.ts` owns process lifecycle.
 */
export function createApp(): Express {
  const app = express();
  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(requestTraceMiddleware);

  // Swagger UI ships inline scripts; mount it before Helmet so CSP does not block the docs page.
  app.use(env.SWAGGER_PATH, swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.get(`${env.SWAGGER_PATH}.json`, (_req, res) => {
    res.json(openApiDocument);
  });

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins.includes('*') ? true : allowedOrigins,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(globalRateLimiter);

  app.use('/health', healthRouter);
  app.use(env.API_PREFIX, apiRouter);

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}

export const app = createApp();

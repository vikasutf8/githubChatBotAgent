import { Router } from 'express';
import { sendSuccess } from '../utils/api-response';
import { traceStep } from '../utils/trace';

// Unauthenticated liveness endpoint used by humans, Docker, and future probes.
export const healthRouter = Router();

/**
 * GET /health — reports process liveness and uptime.
 */
healthRouter.get('/', (_req, res) => {
  traceStep('HEALTH-1', 'health check served');
  sendSuccess(res, {
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

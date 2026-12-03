import { logger } from '../config/logger';

export type TraceDetails = Record<string, unknown>;

/**
 * Emits one scannable step in a request or background-job trace.
 * The step label is always the first part of the message so terminal output
 * reads as `[A] ...`, `[C1] ...`, and so on. Callers must pass only
 * non-sensitive details (IDs, counts, timings), never tokens or source text.
 */
export function traceStep(step: string, message: string, details: TraceDetails = {}): void {
  logger.info({ ...details, step }, `[${step}] ${message}`);
}

/**
 * Per-item diagnostic detail (for example one file or one retry attempt).
 * Visible only when LOG_LEVEL=debug so normal runs stay readable.
 */
export function traceDetail(step: string, message: string, details: TraceDetails = {}): void {
  logger.debug({ ...details, step }, `[${step}] ${message}`);
}

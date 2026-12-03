import { mkdirSync } from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import { env } from './env';

const LOG_DIRECTORY_NAME = 'logs';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * One log file per development process start, named by local wall-clock time
 * and pid so concurrent dev servers cannot collide.
 */
function createLogFileName(now: Date): string {
  const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const timePart = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

  return `app-${datePart}-${timePart}-${process.pid}.log`;
}

/**
 * Creates the local developer log directory and returns the append-only file
 * path. Production keeps stdout JSON only; this file is gitignored and never
 * copied into a container image.
 */
function resolveLogFilePath(): string | null {
  if (env.NODE_ENV !== 'development') {
    return null;
  }

  const logDirectory = path.resolve(process.cwd(), LOG_DIRECTORY_NAME);
  mkdirSync(logDirectory, { recursive: true });

  return path.join(logDirectory, createLogFileName(new Date()));
}

export const logFilePath = resolveLogFilePath();

const transportTargets: pino.TransportTargetOptions[] = [];

if (env.NODE_ENV === 'development') {
  transportTargets.push({
    level: env.LOG_LEVEL,
    target: 'pino-pretty',
    options: {
      colorize: true,
      singleLine: true,
      translateTime: 'SYS:HH:MM:ss.l',
      ignore: 'pid,hostname',
    },
  });
}

if (logFilePath !== null) {
  // The file receives debug-level detail (per-file/per-batch traces) even when
  // the terminal stays at info. Append mode preserves earlier runs.
  transportTargets.push({
    level: 'debug',
    target: 'pino/file',
    options: {
      destination: logFilePath,
      mkdir: true,
      append: true,
    },
  });
}

const useTransport = transportTargets.length > 0;

// Structured JSON logger shared by the whole backend. Development gets both a
// readable terminal stream and a detailed local file; production keeps JSON.
// Secrets are redacted here so no call site can leak credentials by accident.
export const logger = pino({
  level: useTransport ? 'debug' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      'password',
      'passwordHash',
      'accessToken',
      'apiKey',
      'token',
      '*.password',
      '*.passwordHash',
      '*.accessToken',
      '*.apiKey',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
  ...(useTransport ? { transport: { targets: transportTargets } } : {}),
});

import dotenv from 'dotenv';
import { z } from 'zod';

// Single source of runtime configuration. Every env var is validated once at
// startup so the process fails fast instead of crashing deep inside a request.
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  API_PREFIX: z.string().startsWith('/').default('/api/v1'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  SWAGGER_PATH: z.string().startsWith('/').default('/api-docs'),

  MONGODB_URI: z.string().min(1).default('mongodb://localhost:27017/chat_with_github'),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  MONGODB_QUERY_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),

  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),

  GITHUB_API_BASE_URL: z.string().url().default('https://api.github.com'),
  GITHUB_TOKEN: z.string().default(''),
  GITHUB_API_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  GITHUB_CLONE_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),

  GEMINI_API_KEY: z.string().default(''),
  GEMINI_CHAT_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_EMBEDDING_MODEL: z.string().min(1).default('gemini-embedding-001'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),

  PINECONE_API_KEY: z.string().default(''),
  PINECONE_CLOUD: z.string().min(1).default('aws'),
  PINECONE_REGION: z.string().min(1).default('us-east-1'),
  PINECONE_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  PINECONE_READY_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),

  WORKSPACE_BASE_DIR: z.string().default(''),
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(200000),
  MAX_REPO_SIZE_BYTES: z.coerce.number().int().positive().default(500000000),
  MAX_FILES_PER_REPO: z.coerce.number().int().positive().default(5000),
  MAX_CHUNKS_PER_REPO: z.coerce.number().int().positive().default(20000),
  CHUNK_SIZE: z.coerce.number().int().positive().default(1200),
  CHUNK_OVERLAP: z.coerce.number().int().nonnegative().default(200),
  EMBEDDING_DIMENSION: z.coerce.number().int().positive().default(768),
  EMBEDDING_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  UPSERT_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  SYNC_LOCK_TTL_MS: z.coerce.number().int().positive().default(600000),

  RETRIEVAL_TOP_K: z.coerce.number().int().positive().max(50).default(10),
  RETRIEVAL_SCORE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.55),
  CHAT_HISTORY_WINDOW: z.coerce.number().int().positive().default(10),
  CHAT_MAX_INPUT_TOKENS: z.coerce.number().int().positive().default(12000),
  CHAT_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.2),
  MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(1500),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');

  console.error(`Invalid environment configuration:\n${details}`);
  throw new Error('Invalid environment configuration');
}

export const env = Object.freeze(parsedEnv.data);

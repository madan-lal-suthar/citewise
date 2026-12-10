import { z } from 'zod';

/**
 * All configuration comes from environment variables, validated once at startup.
 * A missing or malformed variable fails fast with a clear message instead of a runtime surprise.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().url(),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),

  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
  // Secure cookies need HTTPS. Browsers treat http://localhost specially, but not all do, so it's explicit.
  COOKIE_SECURE: bool.default('false'),
  RATE_LIMIT_DISABLED: bool.default('false'),

  UPLOAD_DIR: z.string().default('/data/uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(25),

  LLM_PROVIDER: z.enum(['openai', 'fake']).default('openai'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  CHAT_MODEL: z.string().default('gpt-4.1-mini'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),

  RETRIEVAL_TOP_K: z.coerce.number().int().min(1).max(30).default(8),
  // Cosine similarity floor for the best vector hit. Below it (and with no keyword hit) we refuse without calling the LLM.
  RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.3),
  WORKER_POLL_MS: z.coerce.number().int().positive().default(1000),
  WORKER_ENABLED: bool.default('true'),
});

export type Config = z.infer<typeof envSchema>;

function loadConfig(): Config {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const cfg = parsed.data;
  if (cfg.LLM_PROVIDER === 'openai' && !cfg.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is required when LLM_PROVIDER=openai (use LLM_PROVIDER=fake for offline tests).');
  }
  return cfg;
}

export const config = loadConfig();

/** Embedding vector size is fixed by the DB column type; text-embedding-3-small produces 1536 dims. */
export const EMBEDDING_DIMENSIONS = 1536;

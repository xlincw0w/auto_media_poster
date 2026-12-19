import { z } from 'zod';

export const THEME_IDS = ['react', 'node', 'agentic-ai', 'system-design', 'devops', 'recap'] as const;

const boolish = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
  return false;
}, z.boolean());

const optionalTheme = z.preprocess(
  (value) => (value === '' || value === null || value === undefined ? undefined : value),
  z.enum(THEME_IDS).optional(),
);

const envSchema = z.object({
  LLM_BASE_URL: z.string().url().default('https://api.cheaperinference.com/v1'),
  LLM_API_KEY: z.string().optional(),
  CHEAPER_INFERENCE_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().min(1).default('deepseek-v4.1-flash'),
  VALIDATOR_MODEL: z.string().min(1).optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  MAX_REVISIONS: z.coerce.number().int().min(0).default(2),
  VALIDATION_THRESHOLD: z.coerce.number().int().min(0).max(100).default(85),
  STRICT_VALIDATION: boolish,
  FORCE_THEME: optionalTheme,
  STATE_FILE: z.string().min(1).default('data/state.json'),
  RUNS_DIR: z.string().min(1).default('data/runs'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  DRY_RUN: boolish,
  X_MAX_CHARS: z.coerce.number().int().positive().default(280),
  X_MAX_THREAD: z.coerce.number().int().min(1).default(6),
  X_CLIENT_ID: z.string().optional(),
  X_CLIENT_SECRET: z.string().optional(),
  X_REFRESH_TOKEN: z.string().optional(),
  X_TOKEN_FILE: z.string().min(1).default('data/x-oauth2.json'),
  X_CALLBACK_URL: z.string().url().default('http://127.0.0.1:8765/callback'),
});

export interface AppConfig {
  llmBaseUrl: string;
  llmApiKey?: string;
  llmModel: string;
  validatorModel: string;
  llmTimeoutMs: number;
  maxRevisions: number;
  validationThreshold: number;
  strictValidation: boolean;
  forceTheme?: (typeof THEME_IDS)[number];
  stateFile: string;
  runsDir: string;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  dryRun: boolean;
  xMaxChars: number;
  xMaxThread: number;
  xClientId?: string;
  xClientSecret?: string;
  /** Seed refresh token (CI / first run); the token file wins once it exists. */
  xRefreshToken?: string;
  xTokenFile: string;
  xCallbackUrl: string;
}

/** Loads `.env` if present (Node >= 20.12 native, no dotenv dependency). */
export function loadDotEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file — rely on real environment variables.
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  const e = parsed.data;
  const llmApiKey = e.LLM_API_KEY || e.CHEAPER_INFERENCE_API_KEY;
  return {
    llmBaseUrl: e.LLM_BASE_URL,
    llmApiKey,
    llmModel: e.LLM_MODEL,
    validatorModel: e.VALIDATOR_MODEL ?? e.LLM_MODEL,
    llmTimeoutMs: e.LLM_TIMEOUT_MS,
    maxRevisions: e.MAX_REVISIONS,
    validationThreshold: e.VALIDATION_THRESHOLD,
    strictValidation: e.STRICT_VALIDATION,
    forceTheme: e.FORCE_THEME,
    stateFile: e.STATE_FILE,
    runsDir: e.RUNS_DIR,
    logLevel: e.LOG_LEVEL,
    dryRun: e.DRY_RUN,
    xMaxChars: e.X_MAX_CHARS,
    xMaxThread: e.X_MAX_THREAD,
    xClientId: e.X_CLIENT_ID,
    xClientSecret: e.X_CLIENT_SECRET,
    xRefreshToken: e.X_REFRESH_TOKEN,
    xTokenFile: e.X_TOKEN_FILE,
    xCallbackUrl: e.X_CALLBACK_URL,
  };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function loadDotEnvIfPresent(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnvIfPresent();

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  appBaseUrl: string;
  webBaseUrl: string;
  corsOrigins: string[];
  databaseUrl: string;
  authSecret: string;
  tokenTtlSeconds: number;
  confirmationTtlSeconds: number;
  highValueThresholdPaise: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  authRateLimitMaxRequests: number;
  llmProvider: 'local' | 'openai' | 'gemini' | 'anthropic';
  llmApiKey: string;
  llmModel: string;
  orderSimulatorEnabled: boolean;
  orderSimulatorIntervalSeconds: number;
  mcpServerUrl: string;
}

const port = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const nodeEnv = process.env.NODE_ENV ?? 'development';

let authSecret = process.env.AUTH_SECRET ?? '';
if (!authSecret || authSecret.startsWith('change-me')) {
  if (nodeEnv === 'production') {
    throw new Error('AUTH_SECRET must be set to a strong random secret in production.');
  }
  // Ephemeral random secret for local development if unset
  authSecret = crypto.randomBytes(32).toString('hex');
}

const rawProvider = (process.env.LLM_PROVIDER ?? 'local').toLowerCase();
const llmProvider: AppConfig['llmProvider'] =
  rawProvider === 'openai' || rawProvider === 'gemini' || rawProvider === 'anthropic'
    ? rawProvider
    : 'local';

const corsRaw = process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://localhost:3000';

export const config: AppConfig = {
  nodeEnv,
  port,
  host: process.env.HOST ?? '0.0.0.0',
  appBaseUrl: process.env.APP_BASE_URL ?? `http://localhost:${port}`,
  webBaseUrl: process.env.WEB_BASE_URL ?? 'http://localhost:5173',
  corsOrigins: corsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  databaseUrl: process.env.DATABASE_URL ?? 'sqlite:./data/twiggy.db',
  authSecret,
  tokenTtlSeconds: Math.max(60, Number.parseInt(process.env.TOKEN_TTL_SECONDS ?? '86400', 10) || 86400),
  confirmationTtlSeconds: Math.max(
    30,
    Number.parseInt(process.env.CONFIRMATION_TTL_SECONDS ?? '300', 10) || 300
  ),
  highValueThresholdPaise:
    (Number.parseInt(process.env.HIGH_VALUE_THRESHOLD_INR ?? '2000', 10) || 2000) * 100,
  rateLimitWindowMs: Math.max(
    1000,
    Number.parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? '60000', 10) || 60000
  ),
  rateLimitMaxRequests: Math.max(
    10,
    Number.parseInt(process.env.RATE_LIMIT_MAX_REQUESTS ?? '600', 10) || 600
  ),
  authRateLimitMaxRequests: Math.max(
    5,
    Number.parseInt(process.env.AUTH_RATE_LIMIT_MAX_REQUESTS ?? '120', 10) || 120
  ),
  llmProvider,
  llmApiKey: process.env.LLM_API_KEY ?? '',
  llmModel:
    process.env.LLM_MODEL ||
    (llmProvider === 'openai'
      ? 'gpt-4o-mini'
      : llmProvider === 'gemini'
        ? 'gemini-2.5-flash'
        : llmProvider === 'anthropic'
          ? 'claude-3-5-sonnet-latest'
          : 'twiggy-local-deterministic-v1'),
  orderSimulatorEnabled: (process.env.ORDER_SIMULATOR_ENABLED ?? 'true').toLowerCase() !== 'false',
  orderSimulatorIntervalSeconds: Math.max(
    2,
    Number.parseInt(process.env.ORDER_SIMULATOR_INTERVAL_SECONDS ?? '12', 10) || 12
  ),
  mcpServerUrl: process.env.MCP_SERVER_URL || `http://127.0.0.1:${port}/mcp`,
};

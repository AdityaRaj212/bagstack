import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_USER_ID } from '../auth';
import type { AiTask, LlmProvider } from './provider';
import { AnthropicProvider } from './anthropic-provider';
import { GeminiProvider } from './gemini-provider';
import { OpenRouterProvider } from './openrouter-provider';
import { OfflineProvider } from './offline-provider';
import { ResilientProvider, sqliteUsageLogger } from './resilient-provider';

export type ProviderName = 'gemini' | 'anthropic' | 'openrouter' | 'offline';

/** What the app uses a model for. Each can have its own, because the best one for questions can't read PDFs. */
export type AiUse = 'questions' | 'imports';

const DEFAULT_MODELS: Record<ProviderName, Record<AiUse, string>> = {
  gemini: { questions: 'gemini-3.8-flash', imports: 'gemini-3.8-flash' },
  anthropic: { questions: 'claude-opus-5-5', imports: 'claude-opus-5-5' },
  openrouter: {
    questions: 'deepseek/deepseek-v4.1-flash', // 270/270, see tests/eval/results/model-comparison.md
    imports: 'openai/gpt-6-luna', // provisional: reads PDFs and photos, but not measured on imports yet
  },
  offline: { questions: 'offline', imports: 'offline' },
};

const PROVIDER_NAMES = Object.keys(DEFAULT_MODELS) as ProviderName[];

const SETTINGS = {
  questions: { provider: 'AI_QUESTIONS_PROVIDER', model: 'AI_QUESTIONS_MODEL' },
  imports: { provider: 'AI_IMPORTS_PROVIDER', model: 'AI_IMPORTS_MODEL' },
} as const satisfies Record<AiUse, unknown>;

/**
 * Longest a request may take, retries included. The routes are cut off after 60s
 * (questions) and 120s (imports, which extract and then categorise), so these have
 * to end first for the user to get an answer or a reason.
 */
const TOTAL_MS: Record<AiTask, number> = { query: 45_000, extract: 80_000, categorize: 25_000 };

/** The sandbox profile that every demo visitor shares. */
export function isDemoProfile(userId?: string | null): boolean {
  return userId === DEFAULT_USER_ID;
}

/**
 * Picks the provider from env: AI_QUESTIONS_PROVIDER or AI_IMPORTS_PROVIDER, then AI_PROVIDER.
 * Each is gemini|anthropic|openrouter|offline. When unset, the first provider with a key wins (Gemini's free tier first), otherwise the
 * offline rule-based provider so CI and keyless installs work.
 * OpenRouter is prepaid, so it is only used when named explicitly: having its key in
 * the environment is not consent to spend.
 *
 * The demo profile is always offline: anyone can enter it without signing in, so
 * a live provider there would let anonymous visitors spend the owner's credits.
 */
export function resolveProviderName(use: AiUse, userId?: string | null): ProviderName {
  if (isDemoProfile(userId)) return 'offline';
  const explicit = namedIn(SETTINGS[use].provider) ?? namedIn('AI_PROVIDER');
  if (explicit) return explicit;
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  return 'offline';
}

function namedIn(setting: string): ProviderName | undefined {
  const value = process.env[setting]?.trim().toLowerCase();
  return PROVIDER_NAMES.find(name => name === value);
}

export function resolveModel(use: AiUse, provider: ProviderName): string {
  if (provider === 'offline') return 'offline';
  // AI_MODEL belongs to AI_PROVIDER, so it says nothing about a provider that was set for this use only
  const shared = namedIn(SETTINGS[use].provider) ? undefined : process.env.AI_MODEL;
  return process.env[SETTINGS[use].model] || shared || DEFAULT_MODELS[provider][use];
}

export function buildBaseProvider(provider: ProviderName, model: string): LlmProvider {
  if (provider === 'gemini') return new GeminiProvider(model);
  if (provider === 'anthropic') return new AnthropicProvider(model);
  if (provider === 'openrouter') return new OpenRouterProvider(model);
  return new OfflineProvider();
}

/** Gemini's free tier costs nothing, but Google may use what is sent to it. Set GEMINI_PAID_TIER=true once billing is on. */
export function isFreeTier(provider: ProviderName): boolean {
  return provider === 'gemini' && process.env.GEMINI_PAID_TIER !== 'true';
}

/** Which model a profile gets, and what the page should say about it. */
export function describeProvider(use: AiUse, userId: string | null) {
  const provider = resolveProviderName(use, userId);
  return { provider, model: resolveModel(use, provider), supportsBinaryInput: provider !== 'offline', freeTier: isFreeTier(provider) };
}

export function createProvider(db: DatabaseSync, userId: string | null, use: AiUse): LlmProvider {
  const provider = resolveProviderName(use, userId);
  return new ResilientProvider(buildBaseProvider(provider, resolveModel(use, provider)), {
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 60_000,
    maxRetries: process.env.AI_MAX_RETRIES !== undefined ? Number(process.env.AI_MAX_RETRIES) : 2,
    totalMs: TOTAL_MS,
    userId,
    logger: sqliteUsageLogger(db),
    freeTier: isFreeTier(provider), // logged as costing nothing
  });
}

/**
 * Daily spend guard. Limits are integer micro-USD. Offline use is free, so it is never blocked.
 * Returns an error message when a limit is exhausted.
 */
export function checkDailyBudget(db: DatabaseSync, userId: string, use: AiUse): string | null {
  if (resolveProviderName(use, userId) === 'offline') return null;
  const perUser = Number(process.env.AI_DAILY_USER_BUDGET_MICRO_USD) || 500_000; // $0.50
  const global = Number(process.env.AI_DAILY_GLOBAL_BUDGET_MICRO_USD) || 10_000_000; // $10
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 19);
  const user = db.prepare(`SELECT COALESCE(SUM(cost_micro_usd), 0) as c FROM ai_usage_log WHERE user_id = ? AND created_at >= ?`).get(userId, since) as any;
  if (user.c >= perUser) return 'Daily AI usage limit reached for this profile. Try again tomorrow.';
  const all = db.prepare(`SELECT COALESCE(SUM(cost_micro_usd), 0) as c FROM ai_usage_log WHERE created_at >= ?`).get(since) as any;
  if (all.c >= global) return 'The AI assistant has hit its daily budget. Try again tomorrow.';
  return null;
}

export { AiImportService } from './import-service';
export { askQuestion } from './query-service';

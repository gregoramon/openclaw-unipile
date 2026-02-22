/**
 * Account resolution: reads config from channels.unipile-whatsapp,
 * merges per-account overrides, falls back to environment variables.
 */

import type { UnipileWhatsAppChannelConfig, ResolvedUnipileAccount } from "./types.js";
import {
  CHANNEL_ID,
  DEFAULT_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  DEFAULT_POLLING_INTERVAL_MS,
  DEFAULT_TYPING_DURATION_MS,
  DEFAULT_RATE_LIMIT_PER_MINUTE,
  ENV_API_KEY,
  ENV_BASE_URL,
  ENV_ACCOUNT_ID,
  ENV_WEBHOOK_SECRET,
  ENV_SUPABASE_URL,
  ENV_SUPABASE_ANON_KEY,
} from "./constants.js";

function getChannelConfig(cfg: any): UnipileWhatsAppChannelConfig | undefined {
  return cfg?.channels?.[CHANNEL_ID];
}

function parseAllowedPhones(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * List all configured account IDs for this channel.
 * Returns ["default"] if there's a base config, plus any named accounts.
 */
export function listAccountIds(cfg: any): string[] {
  const channelCfg = getChannelConfig(cfg);
  if (!channelCfg) return [];

  const ids = new Set<string>();

  const hasApiKey = channelCfg.apiKey || process.env[ENV_API_KEY];
  if (hasApiKey) {
    ids.add("default");
  }

  if (channelCfg.accounts) {
    for (const id of Object.keys(channelCfg.accounts)) {
      ids.add(id);
    }
  }

  return Array.from(ids);
}

/**
 * Resolve a specific account by ID with full defaults applied.
 * Falls back to env vars for the "default" account.
 */
export function resolveAccount(cfg: any, accountId?: string | null): ResolvedUnipileAccount {
  const channelCfg = getChannelConfig(cfg) ?? {};
  const id = accountId || "default";

  const accountOverride = channelCfg.accounts?.[id] ?? {};

  const envApiKey = process.env[ENV_API_KEY] ?? "";
  const envBaseUrl = process.env[ENV_BASE_URL] ?? "";
  const envAccountId = process.env[ENV_ACCOUNT_ID] ?? "";
  const envWebhookSecret = process.env[ENV_WEBHOOK_SECRET] ?? "";

  return {
    accountId: id,
    enabled: accountOverride.enabled ?? channelCfg.enabled ?? true,
    apiKey: channelCfg.apiKey ?? envApiKey,
    baseUrl: channelCfg.baseUrl ?? (envBaseUrl || DEFAULT_BASE_URL),
    mode: channelCfg.mode ?? "webhook",
    pollingIntervalMs: channelCfg.pollingIntervalMs ?? DEFAULT_POLLING_INTERVAL_MS,
    webhookPublicUrl: channelCfg.webhookPublicUrl ?? "",
    relay: {
      provider: channelCfg.relay?.provider ?? "none",
      supabaseUrl: channelCfg.relay?.supabaseUrl ?? process.env[ENV_SUPABASE_URL] ?? "",
      supabaseAnonKey: channelCfg.relay?.supabaseAnonKey ?? process.env[ENV_SUPABASE_ANON_KEY] ?? "",
    },
    unipileAccountId: accountOverride.unipileAccountId ?? envAccountId,
    webhookPath: accountOverride.webhookPath ?? DEFAULT_WEBHOOK_PATH,
    webhookSecret: accountOverride.webhookSecret ?? envWebhookSecret,
    dmPolicy: accountOverride.dmPolicy ?? "allowlist",
    allowedPhones: parseAllowedPhones(accountOverride.allowedPhones),
    rateLimitPerMinute: accountOverride.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MINUTE,
    typingDurationMs: accountOverride.typingDurationMs ?? DEFAULT_TYPING_DURATION_MS,
  };
}

/**
 * Type definitions for the Unipile WhatsApp channel plugin.
 */

/** Tunnel configuration for exposing the webhook server. */
export interface TunnelConfig {
  provider: "ngrok" | "tailscale-serve" | "tailscale-funnel" | "none";
  ngrokAuthToken?: string;
  ngrokDomain?: string;
}

/** Raw channel config from openclaw.json channels.unipile-whatsapp */
export interface UnipileWhatsAppChannelConfig {
  enabled?: boolean;
  apiKey?: string;
  baseUrl?: string;
  mode?: "webhook" | "polling";
  pollingIntervalMs?: number;
  webhookPublicUrl?: string;
  tunnel?: TunnelConfig;
  accounts?: Record<string, UnipileWhatsAppAccountRaw>;
}

/** Raw per-account config (overrides base config) */
export interface UnipileWhatsAppAccountRaw {
  enabled?: boolean;
  unipileAccountId?: string;
  webhookPath?: string;
  webhookSecret?: string;
  dmPolicy?: "open" | "allowlist" | "disabled";
  allowedPhones?: string | string[];
  rateLimitPerMinute?: number;
  typingDurationMs?: number;
}

/** Fully resolved account config with defaults applied */
export interface ResolvedUnipileAccount {
  accountId: string;
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
  mode: "webhook" | "polling";
  pollingIntervalMs: number;
  webhookPublicUrl: string;
  tunnel: TunnelConfig;
  unipileAccountId: string;
  webhookPath: string;
  webhookSecret: string;
  dmPolicy: "open" | "allowlist" | "disabled";
  allowedPhones: string[];
  rateLimitPerMinute: number;
  typingDurationMs: number;
}

/** Unipile webhook payload for message_received event */
export interface UnipileWebhookPayload {
  event: string;
  object: string;
  data: {
    message_id: string;
    chat_id: string;
    text?: string;
    message?: string;
    sender: {
      provider_id: string;
      name?: string;
      display_name?: string;
    };
    is_sender?: boolean;
    is_group?: boolean;
    timestamp?: string;
    attachments?: UnipileAttachment[];
    quoted_message_id?: string;
    location?: {
      latitude: number;
      longitude: number;
      name?: string;
    };
  };
}

/** Unipile attachment in a message */
export interface UnipileAttachment {
  id: string;
  type: string;
  mime_type?: string;
  filename?: string;
  size?: number;
  url?: string;
}

/** Unipile account from the API */
export interface UnipileApiAccount {
  id: string;
  name?: string;
  type: string;
  status: string;
  provider: string;
  created_at?: string;
}

/** Unipile chat from the API */
export interface UnipileApiChat {
  id: string;
  account_id: string;
  name?: string;
  is_group?: boolean;
  last_message_at?: string;
}

/** Unipile message from the API */
export interface UnipileApiMessage {
  id: string;
  chat_id: string;
  text?: string;
  body?: string;
  sender: {
    provider_id: string;
    name?: string;
    display_name?: string;
  };
  is_sender?: boolean;
  is_group?: boolean;
  timestamp?: string;
  attachments?: UnipileAttachment[];
}

/** Unipile webhook from the API */
export interface UnipileApiWebhook {
  id: string;
  url: string;
  events?: string[];
  status?: string;
  created_at?: string;
}

/** Tunnel result returned by startTunnel */
export interface TunnelResult {
  publicUrl: string;
  stop: () => Promise<void>;
  provider: string;
}

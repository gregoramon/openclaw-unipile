/**
 * Type definitions for the Unipile WhatsApp channel plugin.
 */

/** Relay configuration for receiving webhooks via Supabase Realtime. */
export interface RelayConfig {
  provider: "supabase" | "none";
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

/** Raw channel config from openclaw.json channels.unipile-whatsapp */
export interface UnipileWhatsAppChannelConfig {
  enabled?: boolean;
  apiKey?: string;
  baseUrl?: string;
  mode?: "webhook" | "polling" | "relay";
  pollingIntervalMs?: number;
  webhookPublicUrl?: string;
  relay?: RelayConfig;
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
  mode: "webhook" | "polling" | "relay";
  pollingIntervalMs: number;
  webhookPublicUrl: string;
  relay: RelayConfig;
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

/** Unipile message from the REST API */
export interface UnipileApiMessage {
  id: string;
  chat_id: string;
  text?: string;
  body?: string;
  /** 1 = sent by us, 0 = received */
  is_sender?: number;
  timestamp?: string;
  attachments?: UnipileAttachment[];
  sender_id?: string;
  sender_attendee_id?: string;
  /** WhatsApp phone of the chat partner (e.g. "918830643763@s.whatsapp.net") */
  chat_provider_id?: string;
  /** Raw original message JSON (contains pushName for sender display name) */
  original?: string;
  account_id?: string;
}

/** Unipile webhook from the API */
export interface UnipileApiWebhook {
  id: string;
  url: string;
  events?: string[];
  status?: string;
  created_at?: string;
}


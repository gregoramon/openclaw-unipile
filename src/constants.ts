/**
 * Channel constants and defaults.
 */

export const CHANNEL_ID = "unipile-whatsapp";

export const DEFAULT_BASE_URL = "https://api1.unipile.com:13465";
export const DEFAULT_WEBHOOK_PATH = "/webhook/unipile-whatsapp";
export const DEFAULT_POLLING_INTERVAL_MS = 5000;
export const DEFAULT_TYPING_DURATION_MS = 1500;
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 30;

export const ENV_API_KEY = "UNIPILE_API_KEY";
export const ENV_BASE_URL = "UNIPILE_BASE_URL";
export const ENV_ACCOUNT_ID = "UNIPILE_ACCOUNT_ID";
export const ENV_WEBHOOK_SECRET = "UNIPILE_WEBHOOK_SECRET";

export const ENV_SUPABASE_URL = "SUPABASE_URL";
export const ENV_SUPABASE_ANON_KEY = "SUPABASE_ANON_KEY";

export const WHATSAPP_ID_SUFFIX = "@s.whatsapp.net";

/**
 * Convert a phone number to WhatsApp ID format (digits@s.whatsapp.net).
 * If already in that format, returns as-is.
 */
export function toWhatsAppId(phone: string): string {
  if (phone.endsWith(WHATSAPP_ID_SUFFIX)) return phone;
  const digits = phone.replace(/\D/g, "");
  return `${digits}${WHATSAPP_ID_SUFFIX}`;
}

/**
 * Check if a target looks like a phone number (vs a chat ID).
 * Phone numbers contain digits, spaces, dashes, plus signs.
 * Chat IDs are typically base64-like strings.
 */
export function looksLikePhone(target: string): boolean {
  return /^\+?\d[\d\s-]{6,}$/.test(target.trim());
}

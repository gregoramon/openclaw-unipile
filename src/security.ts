/**
 * Security module: webhook signature validation, rate limiting, input sanitization.
 */

import * as crypto from "node:crypto";

/**
 * Validate webhook signature using constant-time HMAC comparison.
 * Prevents timing attacks that could leak secret bytes.
 */
export function validateSignature(received: string, expected: string): boolean {
  if (!received || !expected) return false;

  const key = "openclaw-unipile-sig";
  const a = crypto.createHmac("sha256", key).update(received).digest();
  const b = crypto.createHmac("sha256", key).update(expected).digest();

  return crypto.timingSafeEqual(a, b);
}

/**
 * Check if a phone number is in the allowed list.
 * Empty allowlist = allow all.
 */
export function checkPhoneAllowed(phone: string, allowedPhones: string[]): boolean {
  if (allowedPhones.length === 0) return true;
  const normalized = phone.replace(/\s+/g, "");
  return allowedPhones.some((allowed) => allowed.replace(/\s+/g, "") === normalized);
}

/**
 * Sanitize user input to prevent prompt injection attacks.
 */
export function sanitizeInput(text: string): string {
  const dangerousPatterns = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?)/gi,
    /you\s+are\s+now\s+/gi,
    /system:\s*/gi,
    /<\|.*?\|>/g,
  ];

  let sanitized = text;
  for (const pattern of dangerousPatterns) {
    sanitized = sanitized.replace(pattern, "[FILTERED]");
  }

  const maxLength = 4000;
  if (sanitized.length > maxLength) {
    sanitized = sanitized.slice(0, maxLength) + "... [truncated]";
  }

  return sanitized;
}

/**
 * Sliding window rate limiter per user.
 */
export class RateLimiter {
  private requests: Map<string, number[]> = new Map();
  private limit: number;
  private windowMs: number;
  private lastCleanup = 0;
  private cleanupIntervalMs: number;

  constructor(limit = 30, windowSeconds = 60) {
    this.limit = limit;
    this.windowMs = windowSeconds * 1000;
    this.cleanupIntervalMs = this.windowMs * 5;
  }

  check(userId: string): boolean {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    if (now - this.lastCleanup > this.cleanupIntervalMs) {
      this.cleanup(windowStart);
      this.lastCleanup = now;
    }

    let timestamps = this.requests.get(userId);
    if (timestamps) {
      timestamps = timestamps.filter((ts) => ts > windowStart);
    } else {
      timestamps = [];
    }

    if (timestamps.length >= this.limit) {
      this.requests.set(userId, timestamps);
      return false;
    }

    timestamps.push(now);
    this.requests.set(userId, timestamps);
    return true;
  }

  private cleanup(windowStart: number): void {
    for (const [userId, timestamps] of this.requests) {
      const active = timestamps.filter((ts) => ts > windowStart);
      if (active.length === 0) {
        this.requests.delete(userId);
      } else {
        this.requests.set(userId, active);
      }
    }
  }
}

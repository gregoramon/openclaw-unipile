/**
 * Inbound webhook handler for Unipile message_received events.
 * Parses JSON body, validates signature, delivers to agent.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { validateSignature, checkPhoneAllowed, sanitizeInput, RateLimiter } from "./security.js";
import type { UnipileWebhookPayload, ResolvedUnipileAccount } from "./types.js";

const rateLimiters = new Map<string, RateLimiter>();

function getRateLimiter(account: ResolvedUnipileAccount): RateLimiter {
  let rl = rateLimiters.get(account.accountId);
  if (!rl) {
    rl = new RateLimiter(account.rateLimitPerMinute);
    rateLimiters.set(account.accountId, rl);
  }
  return rl;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const maxSize = 1_048_576;

    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxSize) {
        req.destroy();
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

function respond(res: ServerResponse, statusCode: number, body: Record<string, unknown>) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export interface WebhookHandlerDeps {
  account: ResolvedUnipileAccount;
  deliver: (msg: {
    body: string;
    from: string;
    senderName: string;
    provider: string;
    chatType: string;
    sessionKey: string;
    accountId: string;
    chatId: string;
    messageId: string;
  }) => Promise<string | null>;
  log?: {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
  };
}

/**
 * Create an HTTP request handler for Unipile webhook events.
 *
 * Flow:
 * 1. Only accept POST -> 405
 * 2. Read JSON body (1MB limit)
 * 3. Validate X-Unipile-Signature header -> 401
 * 4. Parse payload, skip is_sender messages
 * 5. Check phone allowlist -> 403
 * 6. Rate limit -> 429
 * 7. Sanitize input
 * 8. Respond 200 immediately
 * 9. Deliver to agent in background
 */
export function createWebhookHandler(deps: WebhookHandlerDeps) {
  const { account, deliver, log } = deps;
  const rateLimiter = getRateLimiter(account);

  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST") {
      respond(res, 405, { error: "Method not allowed" });
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readBody(req);
    } catch (err) {
      log?.error("Failed to read request body", err);
      respond(res, 400, { error: "Invalid request body" });
      return;
    }

    // Signature validation
    if (account.webhookSecret) {
      const signature = req.headers["x-unipile-signature"] as string | undefined;
      if (!signature || !validateSignature(signature, account.webhookSecret)) {
        log?.warn(`Invalid webhook signature from ${req.socket?.remoteAddress}`);
        respond(res, 401, { error: "Invalid signature" });
        return;
      }
    }

    let payload: UnipileWebhookPayload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      respond(res, 400, { error: "Invalid JSON" });
      return;
    }

    // Only handle message_received events
    if (payload.event !== "message_received") {
      respond(res, 200, { ok: true, skipped: payload.event });
      return;
    }

    const data = payload.data;
    if (!data || !data.sender?.provider_id) {
      respond(res, 400, { error: "Missing message data" });
      return;
    }

    // Skip messages sent by us
    if (data.is_sender) {
      respond(res, 200, { ok: true, skipped: "own_message" });
      return;
    }

    const senderPhone = data.sender.provider_id;
    const senderName = data.sender.display_name ?? data.sender.name ?? senderPhone;

    // DM policy
    if (account.dmPolicy === "disabled") {
      respond(res, 403, { error: "DMs are disabled" });
      return;
    }

    if (
      account.dmPolicy === "allowlist" &&
      !checkPhoneAllowed(senderPhone, account.allowedPhones)
    ) {
      log?.warn(`Unauthorized phone: ${senderPhone}`);
      respond(res, 403, { error: "Phone not authorized" });
      return;
    }

    // Rate limit
    if (!rateLimiter.check(senderPhone)) {
      log?.warn(`Rate limit exceeded for: ${senderPhone}`);
      respond(res, 429, { error: "Rate limit exceeded" });
      return;
    }

    const messageText = data.text ?? data.message ?? "";
    let cleanText = sanitizeInput(messageText);

    if (!cleanText) {
      respond(res, 200, { ok: true });
      return;
    }

    // Append location info if present
    if (data.location) {
      const loc = data.location;
      const locText = loc.name
        ? `\n[Location: ${loc.name} (${loc.latitude}, ${loc.longitude})]`
        : `\n[Location: ${loc.latitude}, ${loc.longitude}]`;
      cleanText += locText;
    }

    const preview = cleanText.length > 100 ? `${cleanText.slice(0, 100)}...` : cleanText;
    log?.info(`Message from ${senderName} (${senderPhone}): ${preview}`);

    // Respond 200 immediately
    respond(res, 200, { ok: true });

    // Deliver to agent asynchronously
    try {
      const chatType = data.is_group ? "group" : "direct";
      const sessionKey = `unipile-whatsapp:${senderPhone}`;

      const deliverPromise = deliver({
        body: cleanText,
        from: senderPhone,
        senderName,
        provider: "unipile-whatsapp",
        chatType,
        sessionKey,
        accountId: account.accountId,
        chatId: data.chat_id,
        messageId: data.message_id,
      });

      const timeoutPromise = new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error("Agent response timeout (120s)")), 120_000),
      );

      await Promise.race([deliverPromise, timeoutPromise]);
    } catch (err) {
      const errMsg = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
      log?.error(`Failed to process message from ${senderName}: ${errMsg}`);
    }
  };
}

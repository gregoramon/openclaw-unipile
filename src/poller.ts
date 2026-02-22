/**
 * Polling mode: periodically fetches new messages from Unipile API.
 * Used when webhook mode isn't available (no public URL).
 */

import type { UnipileClient } from "./client.js";
import type { ResolvedUnipileAccount, UnipileApiMessage } from "./types.js";

export interface PollerParams {
  client: UnipileClient;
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
  intervalMs: number;
  signal: AbortSignal;
  log?: {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
  };
}

/**
 * Start a polling loop that fetches new messages from Unipile.
 * Maintains a high-water mark per chat to avoid duplicate processing.
 */
export function startUnipilePoller(params: PollerParams): { stop: () => void } {
  const { client, account, deliver, intervalMs, signal, log } = params;

  // Track last seen timestamp per chat (ISO 8601, used as API `after` cursor)
  const highWaterMarks = new Map<string, string>();
  // Track processed message IDs for client-side dedup
  const processedIds = new Set<string>();
  // Track known chats to avoid listing them every poll
  const knownChatIds = new Set<string>();
  let initialized = false;

  const controller = new AbortController();

  // Link parent signal
  if (signal) {
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  // Only fetch the most recent chats (sorted by last_message_at desc by default).
  // On init we grab a single page to set high-water marks quickly.
  // On subsequent polls we re-fetch the top page so newly active chats appear.
  const DISCOVERY_LIMIT = 25;

  async function discoverChats(): Promise<void> {
    try {
      const result = await client.listUnipileChats({
        accountId: account.unipileAccountId,
        limit: DISCOVERY_LIMIT,
      });
      for (const chat of result.items) {
        knownChatIds.add(chat.id);
      }
    } catch (err) {
      log?.error("Failed to discover chats", err);
    }
  }

  function extractPushName(original?: string): string {
    if (!original) return "";
    try {
      const parsed = JSON.parse(original);
      return parsed.pushName ?? "";
    } catch {
      return "";
    }
  }

  async function processMessage(msg: UnipileApiMessage, chatId: string): Promise<void> {
    const text = msg.text ?? msg.body ?? "";
    if (!text) return;

    // Sender phone from chat_provider_id (e.g. "918830643763@s.whatsapp.net")
    const rawPhone = msg.chat_provider_id ?? msg.sender_id ?? "";
    const senderPhone = rawPhone.replace(/@.*$/, "");
    const senderName = extractPushName(msg.original) || senderPhone;
    const chatType = "direct";
    const sessionKey = `unipile-whatsapp:${senderPhone}`;

    try {
      await deliver({
        body: text,
        from: senderPhone,
        senderName,
        provider: "unipile-whatsapp",
        chatType,
        sessionKey,
        accountId: account.accountId,
        chatId,
        messageId: msg.id,
      });
    } catch (err) {
      log?.error(`Failed to deliver polled message ${msg.id}`, err);
    }
  }

  async function pollOnce(): Promise<void> {
    for (const chatId of knownChatIds) {
      if (controller.signal.aborted) return;

      try {
        const lastSeen = highWaterMarks.get(chatId);
        const messages = await client.fetchRecentMessages({
          chatId,
          limit: 20,
          after: lastSeen,
        });

        if (messages.length === 0) continue;

        // Filter out our own messages (is_sender=1) and sort by timestamp
        const inbound = messages
          .filter((m) => !m.is_sender)
          .sort((a, b) => {
            const ta = a.timestamp ?? "";
            const tb = b.timestamp ?? "";
            return ta.localeCompare(tb);
          });

        // Update high-water mark to the latest timestamp
        const latestTimestamp = messages.reduce((max, m) => {
          const ts = m.timestamp ?? "";
          return ts > max ? ts : max;
        }, highWaterMarks.get(chatId) ?? "");
        if (latestTimestamp) {
          highWaterMarks.set(chatId, latestTimestamp);
        }

        // During init, mark all as seen without delivering
        if (!initialized) {
          for (const msg of messages) {
            processedIds.add(msg.id);
          }
          continue;
        }

        // Deliver only new, unseen inbound messages
        for (const msg of inbound) {
          if (processedIds.has(msg.id)) continue;
          processedIds.add(msg.id);
          await processMessage(msg, chatId);
        }
        // Also mark sent messages as seen
        for (const msg of messages) {
          processedIds.add(msg.id);
        }

        // Cap processedIds to prevent memory growth
        if (processedIds.size > 10000) {
          const entries = [...processedIds];
          for (let i = 0; i < entries.length - 5000; i++) {
            processedIds.delete(entries[i]);
          }
        }
      } catch (err) {
        log?.error(`Failed to poll chat ${chatId}`, err);
      }
    }
  }

  async function runLoop(): Promise<void> {
    log?.info(
      `Starting Unipile poller (account: ${account.accountId}, interval: ${intervalMs}ms)`,
    );

    // Initial discovery + set high-water marks
    await discoverChats();
    await pollOnce();
    initialized = true;
    log?.info(`Poller initialized with ${knownChatIds.size} known chats`);

    while (!controller.signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      if (controller.signal.aborted) break;

      // Periodically re-discover chats (new conversations)
      await discoverChats();
      await pollOnce();
    }

    log?.info("Poller stopped");
  }

  // Start the loop
  runLoop().catch((err) => {
    if (!controller.signal.aborted) {
      log?.error("Poller loop crashed", err);
    }
  });

  return {
    stop: () => {
      controller.abort();
    },
  };
}

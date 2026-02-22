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

  // Track last seen message ID per chat (used as API cursor)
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

  async function discoverChats(): Promise<void> {
    try {
      let cursor: string | undefined;
      do {
        const result = await client.listUnipileChats({
          accountId: account.unipileAccountId,
          limit: 50,
          cursor,
        });
        for (const chat of result.items) {
          knownChatIds.add(chat.id);
        }
        cursor = result.cursor;
      } while (cursor);
    } catch (err) {
      log?.error("Failed to discover chats", err);
    }
  }

  async function processMessage(msg: UnipileApiMessage, chatId: string): Promise<void> {
    const text = msg.text ?? msg.body ?? "";
    if (!text) return;

    const senderPhone = msg.sender?.provider_id ?? "";
    const senderName = msg.sender?.display_name ?? msg.sender?.name ?? senderPhone;
    const chatType = msg.is_group ? "group" : "direct";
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

        // Filter out our own messages and sort by timestamp
        const inbound = messages
          .filter((m) => !m.is_sender)
          .sort((a, b) => {
            const ta = a.timestamp ?? "";
            const tb = b.timestamp ?? "";
            return ta.localeCompare(tb);
          });

        // Update high-water mark
        const lastMsg = messages[messages.length - 1];
        if (lastMsg) {
          highWaterMarks.set(chatId, lastMsg.id);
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

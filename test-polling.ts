/**
 * Test polling mode — listens for new WhatsApp messages and prints them.
 * Send a WhatsApp message to the connected number to see it appear here.
 *
 * Usage: UNIPILE_API_KEY=... UNIPILE_BASE_URL=... bun run test-polling.ts
 */

import { createUnipileClient } from "./src/client.js";
import { startUnipilePoller } from "./src/poller.js";
import type { ResolvedUnipileAccount } from "./src/types.js";

const baseUrl = process.env.UNIPILE_BASE_URL!;
const apiKey = process.env.UNIPILE_API_KEY!;
const unipileAccountId = "tme96XjqTIO32QLKVl1EhQ";

const client = createUnipileClient({ baseUrl, apiKey });

const account: ResolvedUnipileAccount = {
  accountId: "default",
  enabled: true,
  apiKey,
  baseUrl,
  mode: "polling",
  pollingIntervalMs: 5000,
  webhookPublicUrl: "",
  relay: { provider: "none" },
  unipileAccountId,
  webhookPath: "",
  webhookSecret: "",
  dmPolicy: "open",
  allowedPhones: [],
  rateLimitPerMinute: 30,
  typingDurationMs: 1500,
};

const controller = new AbortController();

console.log("Starting poller (polling every 5s)...");
console.log("Send a WhatsApp message to 971528837773 to test.\n");
console.log("Press Ctrl+C to stop.\n");

const poller = startUnipilePoller({
  client,
  account,
  intervalMs: 5000,
  signal: controller.signal,
  deliver: async (msg) => {
    console.log("--- NEW MESSAGE ---");
    console.log(`From:    ${msg.senderName} (${msg.from})`);
    console.log(`Chat:    ${msg.chatId}`);
    console.log(`Type:    ${msg.chatType}`);
    console.log(`Body:    ${msg.body}`);
    console.log(`Session: ${msg.sessionKey}`);
    console.log("-------------------\n");

    return null;
  },
  log: {
    info: (...args) => console.log("[poller]", ...args),
    warn: (...args) => console.warn("[poller]", ...args),
    error: (...args) => console.error("[poller]", ...args),
  },
});

process.on("SIGINT", () => {
  console.log("\nStopping poller...");
  poller.stop();
  setTimeout(() => process.exit(0), 500);
});

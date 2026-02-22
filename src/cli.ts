/**
 * CLI command tree for the Unipile WhatsApp plugin.
 * Registered via api.registerCli().
 */

import type { Command } from "commander";
import { createUnipileClient, type UnipileClient } from "./client.js";
import { resolveAccount } from "./accounts.js";
import { looksLikePhone, toWhatsAppId } from "./constants.js";
import { startTunnel } from "./tunnel.js";

type Logger = {
  info: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
};

function buildClient(cfg: any, accountId?: string): { client: UnipileClient; accountId: string } {
  const account = resolveAccount(cfg, accountId);
  if (!account.apiKey) {
    throw new Error("Unipile API key not configured. Set apiKey in config or UNIPILE_API_KEY env var.");
  }
  return {
    client: createUnipileClient({ baseUrl: account.baseUrl, apiKey: account.apiKey }),
    accountId: account.accountId,
  };
}

export function registerUnipiletCli(params: {
  program: Command;
  config: any;
  logger: Logger;
}) {
  const { program, config, logger } = params;

  const root = program
    .command("unipile")
    .description("Unipile WhatsApp utilities");

  // --- status ---
  root
    .command("status")
    .description("Check Unipile API connectivity and list WhatsApp accounts")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (options: { accountId?: string }) => {
      try {
        const { client } = buildClient(config, options.accountId);
        const accounts = await client.fetchAllUnipileAccounts();
        const whatsapp = accounts.filter(
          (a) => a.provider === "WHATSAPP" || a.type === "WHATSAPP",
        );
        console.log(
          JSON.stringify(
            {
              connected: true,
              totalAccounts: accounts.length,
              whatsappAccounts: whatsapp.length,
              accounts: whatsapp.map((a) => ({
                id: a.id,
                name: a.name,
                status: a.status,
                provider: a.provider,
              })),
            },
            null,
            2,
          ),
        );
      } catch (err) {
        console.log(
          JSON.stringify(
            {
              connected: false,
              error: err instanceof Error ? err.message : String(err),
            },
            null,
            2,
          ),
        );
        process.exitCode = 1;
      }
    });

  // --- accounts ---
  const accountsCmd = root.command("accounts").description("Manage Unipile accounts");

  accountsCmd
    .command("list")
    .description("List all Unipile accounts")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (options: { accountId?: string }) => {
      const { client } = buildClient(config, options.accountId);
      const accounts = await client.fetchAllUnipileAccounts();
      console.log(JSON.stringify(accounts, null, 2));
    });

  accountsCmd
    .command("show")
    .description("Show one Unipile account's details")
    .argument("<id>", "Unipile account ID")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (unipileId: string, options: { accountId?: string }) => {
      const { client } = buildClient(config, options.accountId);
      const accounts = await client.fetchAllUnipileAccounts();
      const found = accounts.find((a) => a.id === unipileId);
      if (!found) {
        console.log(JSON.stringify({ error: `Account ${unipileId} not found` }, null, 2));
        process.exitCode = 1;
        return;
      }
      console.log(JSON.stringify(found, null, 2));
    });

  // --- webhooks ---
  const webhooksCmd = root.command("webhooks").description("Manage Unipile webhooks");

  webhooksCmd
    .command("list")
    .description("List registered webhooks")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (options: { accountId?: string }) => {
      const { client } = buildClient(config, options.accountId);
      const webhooks = await client.listUnipileWebhooks();
      console.log(JSON.stringify(webhooks, null, 2));
    });

  webhooksCmd
    .command("register")
    .description("Register a webhook with Unipile")
    .option("--account-id <id>", "OpenClaw account ID")
    .option("--url <publicUrl>", "Override public URL")
    .option("--tunnel <provider>", "Start tunnel (ngrok, tailscale-serve, tailscale-funnel)")
    .option("--events <events>", "Comma-separated events to subscribe to", "message_received")
    .action(
      async (options: {
        accountId?: string;
        url?: string;
        tunnel?: string;
        events?: string;
      }) => {
        const account = resolveAccount(config, options.accountId);
        const { client } = buildClient(config, options.accountId);

        let publicUrl = options.url ?? account.webhookPublicUrl;

        // Start tunnel if requested
        if (options.tunnel) {
          const gatewayPort = (config as any)?.gateway?.port ?? 3000;
          const provider = options.tunnel as "ngrok" | "tailscale-serve" | "tailscale-funnel";
          const tunnel = await startTunnel(
            { provider, port: gatewayPort, path: account.webhookPath },
            logger,
          );
          if (!tunnel) {
            throw new Error(`Failed to start ${provider} tunnel`);
          }
          publicUrl = tunnel.publicUrl;
          logger.info(`Tunnel started: ${publicUrl}`);
          logger.info("Note: tunnel will stop when this command exits");
        }

        if (!publicUrl) {
          throw new Error(
            "No public URL available. Provide --url, set webhookPublicUrl in config, or use --tunnel.",
          );
        }

        const webhookUrl = publicUrl.includes(account.webhookPath)
          ? publicUrl
          : `${publicUrl}${account.webhookPath}`;

        const events = (options.events ?? "message_received").split(",").map((e) => e.trim());
        const webhookHeaders: Record<string, string> = {};
        if (account.webhookSecret) {
          webhookHeaders["X-Unipile-Signature"] = account.webhookSecret;
        }

        const webhook = await client.createUnipileWebhook({
          url: webhookUrl,
          events,
          headers: Object.keys(webhookHeaders).length > 0 ? webhookHeaders : undefined,
        });

        console.log(JSON.stringify(webhook, null, 2));
      },
    );

  webhooksCmd
    .command("delete")
    .description("Delete a webhook")
    .argument("<webhookId>", "Webhook ID to delete")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (webhookId: string, options: { accountId?: string }) => {
      const { client } = buildClient(config, options.accountId);
      await client.deleteUnipileWebhook(webhookId);
      console.log(JSON.stringify({ ok: true, deleted: webhookId }, null, 2));
    });

  // --- messages ---
  const messagesCmd = root.command("messages").description("Send messages via Unipile");

  messagesCmd
    .command("send")
    .description("Send a text message")
    .option("--chat-id <id>", "Chat ID to send to (existing conversation)")
    .option("--to <phone>", "Phone number to send to (creates new chat if needed)")
    .requiredOption("--text <text>", "Message text")
    .option("--account-id <id>", "OpenClaw account ID")
    .option("--typing-ms <ms>", "Typing indicator duration in ms")
    .action(
      async (options: {
        chatId?: string;
        to?: string;
        text: string;
        accountId?: string;
        typingMs?: string;
      }) => {
        if (!options.chatId && !options.to) {
          throw new Error("Provide either --chat-id or --to <phone>");
        }

        const account = resolveAccount(config, options.accountId);
        const { client } = buildClient(config, options.accountId);
        const typingDuration = options.typingMs
          ? parseInt(options.typingMs, 10)
          : account.typingDurationMs;

        let result;
        if (options.to && looksLikePhone(options.to)) {
          result = await client.startChat({
            accountId: account.unipileAccountId,
            attendeeId: toWhatsAppId(options.to),
            text: options.text,
            typingDuration,
          });
        } else {
          const chatId = options.chatId ?? options.to!;
          result = await client.sendUnipileMessage({
            chatId,
            text: options.text,
            typingDuration,
          });
        }

        console.log(JSON.stringify(result, null, 2));
      },
    );
}

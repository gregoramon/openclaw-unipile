/**
 * CLI command tree for the Unipile WhatsApp plugin.
 * Registered via api.registerCli().
 */

import type { Command } from "commander";
import { createUnipileClient, type UnipileClient } from "./client.js";
import { resolveAccount } from "./accounts.js";
import { looksLikePhone, toWhatsAppId } from "./constants.js";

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
    .option("--events <events>", "Comma-separated events to subscribe to", "message_received")
    .action(
      async (options: {
        accountId?: string;
        url?: string;
        events?: string;
      }) => {
        const account = resolveAccount(config, options.accountId);
        const { client } = buildClient(config, options.accountId);

        const publicUrl = options.url ?? account.webhookPublicUrl;

        if (!publicUrl) {
          throw new Error(
            "No public URL available. Provide --url or set webhookPublicUrl in config.",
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

  // --- relay ---
  const relayCmd = root.command("relay").description("Manage Supabase Realtime relay");

  relayCmd
    .command("setup")
    .description("Deploy Supabase Edge Function and register webhook for relay mode")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (options: { accountId?: string }) => {
      const { client } = buildClient(config, options.accountId);
      const { execFileSync } = await import("node:child_process");
      const { randomBytes } = await import("node:crypto");
      const { existsSync, mkdirSync, copyFileSync } = await import("node:fs");
      const { join, dirname } = await import("node:path");
      const { fileURLToPath } = await import("node:url");

      // Check for supabase CLI
      try {
        execFileSync("which", ["supabase"], { stdio: "ignore" });
      } catch {
        logger.warn("Supabase CLI not found. Install with: brew install supabase/tap/supabase");
        logger.info("");
        logger.info("Manual setup instructions:");
        logger.info("1. Create a Supabase Edge Function named 'unipile-webhook'");
        logger.info("2. Copy the function code from this package's supabase/functions/unipile-webhook/index.ts");
        logger.info("3. Deploy it and set the WEBHOOK_SECRET environment variable");
        logger.info("4. Register the webhook URL with Unipile using: openclaw unipile webhooks register --url <function-url>");
        return;
      }

      // Check if Supabase project is linked
      let projectUrl = "";
      try {
        const statusOutput = execFileSync("supabase", ["status", "--output", "json"], { encoding: "utf-8" });
        const status = JSON.parse(statusOutput);
        projectUrl = status.api?.url || status.API?.URL || "";
      } catch {
        logger.error("Supabase project not linked. Run 'supabase link' first.");
        process.exitCode = 1;
        return;
      }

      // Generate webhook secret
      const webhookSecret = randomBytes(32).toString("hex");

      // Copy Edge Function to project's supabase/functions/
      const pkgDir = dirname(fileURLToPath(import.meta.url));
      const srcFnDir = join(pkgDir, "..", "supabase", "functions", "unipile-webhook");
      const destFnDir = join(process.cwd(), "supabase", "functions", "unipile-webhook");

      if (!existsSync(join(process.cwd(), "supabase", "functions"))) {
        mkdirSync(join(process.cwd(), "supabase", "functions"), { recursive: true });
      }
      if (!existsSync(destFnDir)) {
        mkdirSync(destFnDir, { recursive: true });
      }

      if (existsSync(join(srcFnDir, "index.ts"))) {
        copyFileSync(join(srcFnDir, "index.ts"), join(destFnDir, "index.ts"));
        logger.info("Copied Edge Function to supabase/functions/unipile-webhook/");
      } else {
        logger.warn("Edge Function source not found in package. Create it manually.");
      }

      // Deploy
      try {
        logger.info("Deploying Edge Function...");
        execFileSync("supabase", ["functions", "deploy", "unipile-webhook", "--no-verify-jwt"], {
          stdio: "inherit",
        });
      } catch {
        logger.error("Failed to deploy Edge Function.");
        process.exitCode = 1;
        return;
      }

      // Set secret
      try {
        execFileSync("supabase", ["secrets", "set", `WEBHOOK_SECRET=${webhookSecret}`], {
          stdio: "inherit",
        });
      } catch {
        logger.error("Failed to set webhook secret.");
        process.exitCode = 1;
        return;
      }

      // Register webhook with Unipile
      const functionUrl = projectUrl
        ? `${projectUrl}/functions/v1/unipile-webhook`
        : "<your-project-url>/functions/v1/unipile-webhook";

      try {
        const webhook = await client.createUnipileWebhook({
          url: functionUrl,
          events: ["message_received"],
          headers: { "x-webhook-secret": webhookSecret },
        });
        logger.info(`Webhook registered: ${JSON.stringify(webhook)}`);
      } catch (err) {
        logger.error(`Failed to register webhook: ${err instanceof Error ? err.message : err}`);
        process.exitCode = 1;
        return;
      }

      logger.info("");
      logger.info("Relay setup complete! Add this to your openclaw.json:");
      logger.info("");
      console.log(
        JSON.stringify(
          {
            channels: {
              "unipile-whatsapp": {
                mode: "relay",
                relay: {
                  provider: "supabase",
                  supabaseUrl: projectUrl || "<your-supabase-url>",
                  supabaseAnonKey: "<your-anon-key>",
                },
              },
            },
          },
          null,
          2,
        ),
      );
    });

  relayCmd
    .command("status")
    .description("Check relay connection status")
    .option("--account-id <id>", "OpenClaw account ID")
    .action(async (options: { accountId?: string }) => {
      const account = resolveAccount(config, options.accountId);

      if (account.mode !== "relay") {
        console.log(
          JSON.stringify({ relay: false, mode: account.mode, message: "Account is not in relay mode" }, null, 2),
        );
        return;
      }

      if (!account.relay.supabaseUrl || !account.relay.supabaseAnonKey) {
        console.log(
          JSON.stringify({ relay: false, error: "Missing supabaseUrl or supabaseAnonKey" }, null, 2),
        );
        process.exitCode = 1;
        return;
      }

      // Quick connectivity check
      try {
        const { startRelay } = await import("./relay.js");
        const relay = await startRelay({
          config: account.relay,
          channelName: "unipile-events",
          onMessage: () => {},
          log: logger,
        });

        await new Promise((r) => setTimeout(r, 2000));
        relay.stop();

        console.log(
          JSON.stringify(
            {
              relay: true,
              supabaseUrl: account.relay.supabaseUrl,
              channelName: "unipile-events",
              status: "connected",
            },
            null,
            2,
          ),
        );
      } catch (err) {
        console.log(
          JSON.stringify(
            {
              relay: false,
              error: err instanceof Error ? err.message : String(err),
            },
            null,
            2,
          ),
        );
        process.exitCode = 1;
      }
    });
}

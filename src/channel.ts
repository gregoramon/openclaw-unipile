/**
 * Unipile WhatsApp Channel Plugin for OpenClaw.
 *
 * Implements the ChannelPlugin interface with webhook and polling modes.
 */

import {
  DEFAULT_ACCOUNT_ID,
  setAccountEnabledInConfigSection,
  registerPluginHttpRoute,
  buildChannelConfigSchema,
} from "openclaw/plugin-sdk";
import { z } from "zod";
import { listAccountIds, resolveAccount } from "./accounts.js";
import { createUnipileClient } from "./client.js";
import { CHANNEL_ID, looksLikePhone, toWhatsAppId } from "./constants.js";
import { getUnipileRuntime } from "./runtime.js";
import { startUnipilePoller } from "./poller.js";
import type { ResolvedUnipileAccount } from "./types.js";
import { createWebhookHandler, createPayloadHandler } from "./webhook-handler.js";

const UnipileConfigSchema = buildChannelConfigSchema(z.object({}).passthrough());

export function createUnipileWhatsAppPlugin() {
  return {
    id: CHANNEL_ID,

    meta: {
      id: CHANNEL_ID,
      label: "WhatsApp (Unipile)",
      selectionLabel: "WhatsApp via Unipile",
      detailLabel: "WhatsApp (Unipile)",
      docsPath: "unipile-whatsapp",
      blurb: "WhatsApp channel powered by Unipile's managed messaging API.",
      order: 52,
    },

    capabilities: {
      chatTypes: ["direct" as const, "group" as const],
      media: true,
      threads: false,
      reactions: true,
      edit: false,
      unsend: false,
      reply: true,
      effects: false,
      blockStreaming: false,
    },

    reload: { configPrefixes: [`channels.${CHANNEL_ID}`] },

    configSchema: UnipileConfigSchema,

    config: {
      listAccountIds: (cfg: any) => listAccountIds(cfg),
      resolveAccount: (cfg: any, accountId?: string | null) => resolveAccount(cfg, accountId),
      defaultAccountId: (_cfg: any) => DEFAULT_ACCOUNT_ID,
      setAccountEnabled: ({ cfg, accountId, enabled }: any) => {
        const channelConfig = cfg?.channels?.[CHANNEL_ID] ?? {};
        if (accountId === DEFAULT_ACCOUNT_ID) {
          return {
            ...cfg,
            channels: {
              ...cfg.channels,
              [CHANNEL_ID]: { ...channelConfig, enabled },
            },
          };
        }
        return setAccountEnabledInConfigSection({
          cfg,
          sectionKey: `channels.${CHANNEL_ID}`,
          accountId,
          enabled,
        });
      },
    },

    pairing: {
      idLabel: "whatsappPhone",
      normalizeAllowEntry: (entry: string) => entry.replace(/\s+/g, "").trim(),
      notifyApproval: async ({ cfg, id }: { cfg: any; id: string }) => {
        const account = resolveAccount(cfg);
        if (!account.apiKey) return;
        // Best-effort notification not supported without a chat_id
      },
    },

    security: {
      resolveDmPolicy: ({
        cfg,
        accountId,
        account,
      }: {
        cfg: any;
        accountId?: string | null;
        account: ResolvedUnipileAccount;
      }) => {
        const resolvedAccountId = accountId ?? account.accountId ?? DEFAULT_ACCOUNT_ID;
        const channelCfg = (cfg as any).channels?.[CHANNEL_ID];
        const useAccountPath = Boolean(channelCfg?.accounts?.[resolvedAccountId]);
        const basePath = useAccountPath
          ? `channels.${CHANNEL_ID}.accounts.${resolvedAccountId}.`
          : `channels.${CHANNEL_ID}.`;
        return {
          policy: account.dmPolicy ?? "allowlist",
          allowFrom: account.allowedPhones ?? [],
          policyPath: `${basePath}dmPolicy`,
          allowFromPath: basePath,
          approveHint: `openclaw pairing approve ${CHANNEL_ID} <code>`,
          normalizeEntry: (raw: string) => raw.replace(/\s+/g, "").trim(),
        };
      },
      collectWarnings: ({ account }: { account: ResolvedUnipileAccount }) => {
        const warnings: string[] = [];
        if (!account.apiKey) {
          warnings.push(
            "- Unipile WhatsApp: apiKey is not configured. The channel will not work.",
          );
        }
        if (!account.unipileAccountId) {
          warnings.push(
            "- Unipile WhatsApp: unipileAccountId is not configured. Messages cannot be routed.",
          );
        }
        if (account.mode === "webhook" && !account.webhookSecret) {
          warnings.push(
            "- Unipile WhatsApp: webhookSecret is not set. Webhook requests will not be authenticated.",
          );
        }
        if (account.dmPolicy === "open") {
          warnings.push(
            '- Unipile WhatsApp: dmPolicy="open" allows any phone number to message the bot. Consider "allowlist" for production use.',
          );
        }
        return warnings;
      },
    },

    messaging: {
      normalizeTarget: (target: string) => {
        const trimmed = target.trim();
        if (!trimmed) return undefined;
        return trimmed.replace(/^unipile[-_]?whatsapp:/i, "").trim();
      },
      targetResolver: {
        looksLikeId: (id: string) => {
          const trimmed = id?.trim();
          if (!trimmed) return false;
          return /^\+?\d[\d\s-]{6,}$/.test(trimmed) || /^unipile[-_]?whatsapp:/i.test(trimmed);
        },
        hint: "<phone>",
      },
    },

    directory: {
      self: async () => null,
      listPeers: async () => [],
      listGroups: async () => [],
    },

    outbound: {
      deliveryMode: "gateway" as const,
      textChunkLimit: 4000,

      sendText: async ({ to, text, accountId, account: ctxAccount }: any) => {
        const account: ResolvedUnipileAccount = ctxAccount ?? resolveAccount({}, accountId);
        if (!account.apiKey) {
          throw new Error("Unipile API key not configured");
        }

        const client = createUnipileClient({
          baseUrl: account.baseUrl,
          apiKey: account.apiKey,
        });

        // If target looks like a phone number, start a new chat
        if (looksLikePhone(to)) {
          const result = await client.startChat({
            accountId: account.unipileAccountId,
            attendeeId: toWhatsAppId(to),
            text,
            typingDuration: account.typingDurationMs,
          });
          return { channel: CHANNEL_ID, messageId: result.message_id, chatId: result.chat_id };
        }

        const result = await client.sendUnipileMessage({
          chatId: to,
          text,
          typingDuration: account.typingDurationMs,
        });

        return { channel: CHANNEL_ID, messageId: result.message_id, chatId: to };
      },

      sendMedia: async ({ to, mediaUrl, accountId, account: ctxAccount }: any) => {
        const account: ResolvedUnipileAccount = ctxAccount ?? resolveAccount({}, accountId);
        if (!account.apiKey) {
          throw new Error("Unipile API key not configured");
        }
        if (!mediaUrl) {
          throw new Error("No media URL provided");
        }

        const client = createUnipileClient({
          baseUrl: account.baseUrl,
          apiKey: account.apiKey,
        });

        // If target is a phone, start a chat with the media as text fallback
        // (Unipile startChat doesn't support attachments, so send text first then media)
        let chatId = to;
        if (looksLikePhone(to)) {
          const chat = await client.startChat({
            accountId: account.unipileAccountId,
            attendeeId: toWhatsAppId(to),
            text: "",
          });
          chatId = chat.chat_id;
        }

        // Fetch the media to determine type
        const mediaRes = await fetch(mediaUrl);
        if (!mediaRes.ok) {
          throw new Error(`Failed to fetch media: ${mediaRes.status}`);
        }
        const buffer = Buffer.from(await mediaRes.arrayBuffer());
        const contentType = mediaRes.headers.get("content-type") ?? "application/octet-stream";
        const isVoice =
          contentType.startsWith("audio/") &&
          (mediaUrl.endsWith(".mp3") ||
            mediaUrl.endsWith(".m4a") ||
            mediaUrl.endsWith(".ogg") ||
            contentType.includes("ogg"));

        let result;
        if (isVoice) {
          const ext = mediaUrl.split(".").pop() ?? "m4a";
          result = await client.sendUnipileVoiceMessage({
            chatId,
            buffer,
            filename: `voice.${ext}`,
          });
        } else {
          const ext = contentType.split("/").pop()?.split(";")[0] ?? "bin";
          result = await client.sendUnipileMedia({
            chatId,
            attachments: [{ buffer, filename: `media.${ext}`, contentType }],
          });
        }

        return { channel: CHANNEL_ID, messageId: result.message_id, chatId };
      },
    },

    gateway: {
      startAccount: async (ctx: any) => {
        const { cfg, accountId, log } = ctx;
        const account = resolveAccount(cfg, accountId);

        if (!account.enabled) {
          log?.info?.(`Unipile WhatsApp account ${accountId} is disabled, skipping`);
          return { stop: () => {} };
        }

        if (!account.apiKey) {
          log?.warn?.(
            `Unipile WhatsApp account ${accountId} not configured (missing apiKey)`,
          );
          return { stop: () => {} };
        }

        const client = createUnipileClient({
          baseUrl: account.baseUrl,
          apiKey: account.apiKey,
        });

        const cleanupFns: (() => void | Promise<void>)[] = [];

        // Deliver callback shared by both modes
        const deliverMessage = async (msg: {
          body: string;
          from: string;
          senderName: string;
          provider: string;
          chatType: string;
          sessionKey: string;
          accountId: string;
          chatId: string;
          messageId: string;
        }) => {
          const rt = getUnipileRuntime();
          const currentCfg = await rt.config.loadConfig();

          const msgCtx = {
            Body: msg.body,
            From: msg.from,
            To: account.unipileAccountId,
            SessionKey: msg.sessionKey,
            AccountId: account.accountId,
            OriginatingChannel: CHANNEL_ID as any,
            OriginatingTo: msg.chatId,
            ChatType: msg.chatType,
            SenderName: msg.senderName,
            MessageSid: msg.messageId,
          };

          await rt.channel.reply.dispatchReplyWithBufferedBlockDispatcher({
            ctx: msgCtx,
            cfg: currentCfg,
            dispatcherOptions: {
              deliver: async (payload: { text?: string; body?: string }) => {
                const text = payload?.text ?? payload?.body;
                if (text) {
                  await client.sendUnipileMessage({
                    chatId: msg.chatId,
                    text,
                    typingDuration: account.typingDurationMs,
                  });
                }
              },
              onReplyStart: () => {
                log?.info?.(`Agent reply started for ${msg.from}`);
              },
            },
          });

          return null;
        };

        if (account.mode === "polling") {
          // Polling mode
          log?.info?.(
            `Starting Unipile WhatsApp in polling mode (account: ${accountId}, interval: ${account.pollingIntervalMs}ms)`,
          );

          const abortController = new AbortController();
          const poller = startUnipilePoller({
            client,
            account,
            deliver: deliverMessage,
            intervalMs: account.pollingIntervalMs,
            signal: abortController.signal,
            log,
          });

          cleanupFns.push(() => poller.stop());
        } else if (account.mode === "relay") {
          // Relay mode — subscribe to Supabase Realtime broadcast
          log?.info?.(
            `Starting Unipile WhatsApp in relay mode (account: ${accountId})`,
          );

          const { startRelay } = await import("./relay.js");
          const payloadHandler = createPayloadHandler({
            account,
            deliver: deliverMessage,
            log,
          });

          const relay = await startRelay({
            config: account.relay,
            channelName: "unipile-events",
            onMessage: (payload) => {
              payloadHandler(payload).catch((err) => {
                log?.error?.("Relay message processing error", err);
              });
            },
            log,
          });

          cleanupFns.push(() => relay.stop());
        } else {
          // Webhook mode — direct HTTP, requires public URL
          log?.info?.(
            `Starting Unipile WhatsApp in webhook mode (account: ${accountId}, path: ${account.webhookPath})`,
          );

          const handler = createWebhookHandler({
            account,
            deliver: deliverMessage,
            log,
          });

          const unregister = registerPluginHttpRoute({
            path: account.webhookPath,
            pluginId: CHANNEL_ID,
            accountId: account.accountId,
            log: (msg: string) => log?.info?.(msg),
            handler,
          });

          cleanupFns.push(() => {
            if (typeof unregister === "function") unregister();
          });

          log?.info?.(`Registered HTTP route: ${account.webhookPath} for Unipile WhatsApp`);
        }

        return {
          stop: async () => {
            log?.info?.(`Stopping Unipile WhatsApp channel (account: ${accountId})`);
            for (const fn of cleanupFns) {
              try {
                await fn();
              } catch (err) {
                log?.error?.("Cleanup error", err);
              }
            }
          },
        };
      },

      stopAccount: async (ctx: any) => {
        ctx.log?.info?.(`Unipile WhatsApp account ${ctx.accountId} stopped`);
      },
    },

    agentPrompt: {
      messageToolHints: () => [
        "",
        "### WhatsApp (Unipile) Formatting",
        "WhatsApp supports basic formatting:",
        "",
        "**Bold**: *text* (wrap in single asterisks)",
        "**Italic**: _text_ (wrap in underscores)",
        "**Monospace**: ```text``` (wrap in triple backticks)",
        "**Strikethrough**: ~text~ (wrap in tildes)",
        "",
        "**Media**: Images, documents, and voice messages are supported.",
        "**Reactions**: You can react to messages with emoji.",
        "**Reply**: You can quote-reply to specific messages.",
        "",
        "**Limitations**:",
        "- No buttons, cards, or interactive elements",
        "- No message editing after send",
        "- Keep messages under 4000 characters",
        "",
        "**Best practices**:",
        "- Use short, clear responses",
        "- Use WhatsApp formatting for emphasis",
        "- Use line breaks to separate sections",
      ],
    },
  };
}

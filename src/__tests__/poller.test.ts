import { describe, it, expect, mock, beforeEach, spyOn } from "bun:test";
import { startUnipilePoller } from "../poller.js";
import type { UnipileClient } from "../client.js";
import type { ResolvedUnipileAccount } from "../types.js";

function mockAccount(): ResolvedUnipileAccount {
  return {
    accountId: "default",
    enabled: true,
    apiKey: "test-key",
    baseUrl: "https://api.test.com",
    mode: "polling",
    pollingIntervalMs: 100,
    webhookPublicUrl: "",
    relay: { provider: "none" },
    unipileAccountId: "ua-123",
    webhookPath: "/webhook/unipile-whatsapp",
    webhookSecret: "",
    dmPolicy: "open",
    allowedPhones: [],
    rateLimitPerMinute: 30,
    typingDurationMs: 1500,
  };
}

function mockClient(
  chats: { id: string; account_id: string }[] = [],
  messagesByChat: Record<string, any[]> = {},
): UnipileClient {
  return {
    fetchAllUnipileAccounts: mock(() => Promise.resolve([])),
    sendUnipileMessage: mock(() => Promise.resolve({ message_id: "sent-1" })),
    sendUnipileMedia: mock(() => Promise.resolve({ message_id: "sent-2" })),
    sendUnipileVoiceMessage: mock(() => Promise.resolve({ message_id: "sent-3" })),
    downloadUnipileAttachment: mock(() =>
      Promise.resolve({ buffer: Buffer.from(""), contentType: "application/octet-stream" }),
    ),
    addUnipileReaction: mock(() => Promise.resolve()),
    fetchRecentMessages: mock(({ chatId }: { chatId: string }) =>
      Promise.resolve(messagesByChat[chatId] ?? []),
    ),
    listUnipileChats: mock(() =>
      Promise.resolve({ items: chats, cursor: undefined }),
    ),
    createUnipileWebhook: mock(() =>
      Promise.resolve({ id: "wh-1", url: "https://example.com/wh" }),
    ),
    listUnipileWebhooks: mock(() => Promise.resolve([])),
    deleteUnipileWebhook: mock(() => Promise.resolve()),
  };
}

describe("startUnipilePoller", () => {
  it("discovers chats and sets high-water marks on init", async () => {
    const chats = [{ id: "chat-1", account_id: "ua-123" }];
    const messages = {
      "chat-1": [
        {
          id: "msg-1",
          chat_id: "chat-1",
          text: "old message",
          chat_provider_id: "+15551234567@s.whatsapp.net",
          is_sender: 0,
          timestamp: "2024-01-01T00:00:00Z",
        },
      ],
    };

    const deliverMock = mock(() => Promise.resolve(null));
    const client = mockClient(chats, messages);
    const controller = new AbortController();

    const poller = startUnipilePoller({
      client,
      account: mockAccount(),
      deliver: deliverMock,
      intervalMs: 100,
      signal: controller.signal,
    });

    // Wait for initialization
    await new Promise((r) => setTimeout(r, 200));

    // Should NOT deliver old messages during init
    expect(deliverMock).not.toHaveBeenCalled();

    poller.stop();
  });

  it("delivers new messages after initialization", async () => {
    const chats = [{ id: "chat-1", account_id: "ua-123" }];
    let callCount = 0;
    const client = mockClient(chats);

    // Override fetchRecentMessages to return new messages after init
    (client.fetchRecentMessages as any).mockImplementation(
      ({ chatId }: { chatId: string }) => {
        callCount++;
        if (callCount <= 1) {
          // Init call: return one message to set high-water mark
          return Promise.resolve([
            {
              id: "msg-old",
              chat_id: chatId,
              text: "old",
              chat_provider_id: "+15551234567@s.whatsapp.net",
              is_sender: 0,
              timestamp: "2024-01-01T00:00:00Z",
            },
          ]);
        }
        // Subsequent calls: return a new message
        return Promise.resolve([
          {
            id: "msg-old",
            chat_id: chatId,
            text: "old",
            chat_provider_id: "+15551234567@s.whatsapp.net",
            is_sender: 0,
            timestamp: "2024-01-01T00:00:00Z",
          },
          {
            id: "msg-new",
            chat_id: chatId,
            text: "Hello from WhatsApp!",
            chat_provider_id: "+15559876543@s.whatsapp.net",
            original: '{"pushName":"Alice"}',
            is_sender: 0,
            timestamp: "2024-01-02T00:00:00Z",
          },
        ]);
      },
    );

    const deliverMock = mock(() => Promise.resolve(null));
    const controller = new AbortController();

    const poller = startUnipilePoller({
      client,
      account: mockAccount(),
      deliver: deliverMock,
      intervalMs: 100,
      signal: controller.signal,
    });

    // Wait for init + at least one poll cycle
    await new Promise((r) => setTimeout(r, 400));
    poller.stop();

    // Should have delivered the new message
    expect(deliverMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    const delivered = deliverMock.mock.calls[0][0] as any;
    expect(delivered.body).toBe("Hello from WhatsApp!");
    expect(delivered.from).toBe("+15559876543");
  });

  it("skips own messages (is_sender)", async () => {
    const chats = [{ id: "chat-1", account_id: "ua-123" }];
    let callCount = 0;
    const client = mockClient(chats);

    (client.fetchRecentMessages as any).mockImplementation(() => {
      callCount++;
      if (callCount <= 1) {
        return Promise.resolve([]);
      }
      return Promise.resolve([
        {
          id: "msg-sent",
          chat_id: "chat-1",
          text: "I sent this",
          chat_provider_id: "+15550000000@s.whatsapp.net",
          is_sender: 1,
          timestamp: "2024-01-02T00:00:00Z",
        },
      ]);
    });

    const deliverMock = mock(() => Promise.resolve(null));
    const controller = new AbortController();

    const poller = startUnipilePoller({
      client,
      account: mockAccount(),
      deliver: deliverMock,
      intervalMs: 100,
      signal: controller.signal,
    });

    await new Promise((r) => setTimeout(r, 400));
    poller.stop();

    expect(deliverMock).not.toHaveBeenCalled();
  });

  it("stops cleanly when abort signal fires", async () => {
    const client = mockClient();
    const deliverMock = mock(() => Promise.resolve(null));
    const controller = new AbortController();

    const poller = startUnipilePoller({
      client,
      account: mockAccount(),
      deliver: deliverMock,
      intervalMs: 50,
      signal: controller.signal,
    });

    await new Promise((r) => setTimeout(r, 100));
    poller.stop();

    // Wait to confirm no more polling
    const callsBefore = (client.listUnipileChats as any).mock.calls.length;
    await new Promise((r) => setTimeout(r, 200));
    const callsAfter = (client.listUnipileChats as any).mock.calls.length;

    // Should have stopped polling (at most 1 extra call from in-flight poll)
    expect(callsAfter - callsBefore).toBeLessThanOrEqual(1);
  });
});

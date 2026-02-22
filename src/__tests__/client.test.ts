import { describe, it, expect, beforeEach, mock, spyOn } from "bun:test";
import { createUnipileClient } from "../client.js";

// Mock fetch globally
const mockFetch = mock(() =>
  Promise.resolve(
    new Response(JSON.stringify({ items: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  ),
);

describe("createUnipileClient", () => {
  beforeEach(() => {
    mockFetch.mockClear();
    spyOn(globalThis, "fetch").mockImplementation(mockFetch as any);
  });

  it("sets X-API-KEY header on requests", async () => {
    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "test-api-key",
    });

    await client.fetchAllUnipileAccounts();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test.com/api/v1/accounts");
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("test-api-key");
  });

  it("fetchAllUnipileAccounts paginates with cursor", async () => {
    let callCount = 0;
    mockFetch.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{ id: "acc1", name: "Account 1", type: "WHATSAPP", status: "active", provider: "WHATSAPP" }],
              cursor: "next-page",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [{ id: "acc2", name: "Account 2", type: "WHATSAPP", status: "active", provider: "WHATSAPP" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "key",
    });

    const accounts = await client.fetchAllUnipileAccounts();
    expect(accounts.length).toBe(2);
    expect(accounts[0].id).toBe("acc1");
    expect(accounts[1].id).toBe("acc2");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("sendUnipileMessage sends multipart form data", async () => {
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ message_id: "msg-123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "key",
    });

    const result = await client.sendUnipileMessage({
      chatId: "chat-abc",
      text: "Hello!",
      typingDuration: 1500,
    });

    expect(result.message_id).toBe("msg-123");
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test.com/api/v1/chats/chat-abc/messages");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("throws on API error", async () => {
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response("Unauthorized", {
          status: 401,
          headers: { "Content-Type": "text/plain" },
        }),
      ),
    );

    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "bad-key",
    });

    await expect(client.fetchAllUnipileAccounts()).rejects.toThrow("Unipile API error 401");
  });

  it("listUnipileWebhooks returns webhook list", async () => {
    const webhooks = [
      { id: "wh-1", url: "https://example.com/webhook", events: ["message_received"] },
    ];
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ items: webhooks }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "key",
    });

    const result = await client.listUnipileWebhooks();
    expect(result.length).toBe(1);
    expect(result[0].id).toBe("wh-1");
  });

  it("deleteUnipileWebhook sends DELETE request", async () => {
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "key",
    });

    await client.deleteUnipileWebhook("wh-1");

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test.com/api/v1/webhooks/wh-1");
    expect(init.method).toBe("DELETE");
  });

  it("addUnipileReaction posts reaction", async () => {
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const client = createUnipileClient({
      baseUrl: "https://api.test.com",
      apiKey: "key",
    });

    await client.addUnipileReaction({ messageId: "msg-1", reaction: "thumbsup" });

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test.com/api/v1/messages/msg-1/reaction");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ reaction: "thumbsup" });
  });
});

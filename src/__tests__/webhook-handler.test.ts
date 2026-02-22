import { describe, it, expect, mock } from "bun:test";
import { createWebhookHandler, type WebhookHandlerDeps } from "../webhook-handler.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ResolvedUnipileAccount } from "../types.js";

function mockAccount(overrides?: Partial<ResolvedUnipileAccount>): ResolvedUnipileAccount {
  return {
    accountId: "default",
    enabled: true,
    apiKey: "test-key",
    baseUrl: "https://api.test.com",
    mode: "webhook",
    pollingIntervalMs: 5000,
    webhookPublicUrl: "",
    tunnel: { provider: "none" },
    unipileAccountId: "ua-123",
    webhookPath: "/webhook/unipile-whatsapp",
    webhookSecret: "test-secret",
    dmPolicy: "open",
    allowedPhones: [],
    rateLimitPerMinute: 30,
    typingDurationMs: 1500,
    ...overrides,
  };
}

function createMockReq(method: string, body: string, headers?: Record<string, string>) {
  const req = {
    method,
    headers: headers ?? {},
    socket: { remoteAddress: "127.0.0.1" },
    on: mock((event: string, cb: (...args: any[]) => void) => {
      if (event === "data") cb(Buffer.from(body));
      if (event === "end") cb();
      return req;
    }),
    destroy: mock(),
  } as unknown as IncomingMessage;
  return req;
}

function createMockRes() {
  let statusCode = 0;
  let responseBody = "";
  const res = {
    writeHead: mock((code: number) => {
      statusCode = code;
    }),
    end: mock((body: string) => {
      responseBody = body;
    }),
    getStatusCode: () => statusCode,
    getBody: () => responseBody,
  } as unknown as ServerResponse & { getStatusCode: () => number; getBody: () => string };
  return res;
}

describe("createWebhookHandler", () => {
  it("rejects non-POST requests", async () => {
    const handler = createWebhookHandler({
      account: mockAccount(),
      deliver: mock(() => Promise.resolve(null)),
    });

    const req = createMockReq("GET", "");
    const res = createMockRes();
    await handler(req, res);

    expect(res.writeHead).toHaveBeenCalledWith(405, expect.anything());
  });

  it("rejects invalid signature", async () => {
    const handler = createWebhookHandler({
      account: mockAccount({ webhookSecret: "correct-secret" }),
      deliver: mock(() => Promise.resolve(null)),
    });

    const payload = JSON.stringify({
      event: "message_received",
      data: {
        message_id: "m1",
        chat_id: "c1",
        text: "hello",
        sender: { provider_id: "+15551234567" },
      },
    });

    const req = createMockReq("POST", payload, {
      "x-unipile-signature": "wrong-signature",
    });
    const res = createMockRes();
    await handler(req, res);

    expect(res.writeHead).toHaveBeenCalledWith(401, expect.anything());
  });

  it("skips own messages (is_sender)", async () => {
    const handler = createWebhookHandler({
      account: mockAccount({ webhookSecret: "" }),
      deliver: mock(() => Promise.resolve(null)),
    });

    const payload = JSON.stringify({
      event: "message_received",
      data: {
        message_id: "m1",
        chat_id: "c1",
        text: "hello",
        sender: { provider_id: "+15551234567" },
        is_sender: true,
      },
    });

    const req = createMockReq("POST", payload);
    const res = createMockRes();
    await handler(req, res);

    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
    const body = JSON.parse(res.end.mock.calls[0][0] as string);
    expect(body.skipped).toBe("own_message");
  });

  it("rejects unauthorized phone in allowlist mode", async () => {
    const handler = createWebhookHandler({
      account: mockAccount({
        webhookSecret: "",
        dmPolicy: "allowlist",
        allowedPhones: ["+15559999999"],
      }),
      deliver: mock(() => Promise.resolve(null)),
    });

    const payload = JSON.stringify({
      event: "message_received",
      data: {
        message_id: "m1",
        chat_id: "c1",
        text: "hello",
        sender: { provider_id: "+15551234567" },
      },
    });

    const req = createMockReq("POST", payload);
    const res = createMockRes();
    await handler(req, res);

    expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything());
  });

  it("delivers valid message and responds 200", async () => {
    const deliverMock = mock(() => Promise.resolve(null));
    const handler = createWebhookHandler({
      account: mockAccount({ webhookSecret: "" }),
      deliver: deliverMock,
    });

    const payload = JSON.stringify({
      event: "message_received",
      data: {
        message_id: "m1",
        chat_id: "c1",
        text: "Hello bot!",
        sender: { provider_id: "+15551234567", name: "Test User" },
      },
    });

    const req = createMockReq("POST", payload);
    const res = createMockRes();
    await handler(req, res);

    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());

    // Wait for async delivery
    await new Promise((r) => setTimeout(r, 50));

    expect(deliverMock).toHaveBeenCalledTimes(1);
    const deliveredMsg = deliverMock.mock.calls[0][0] as any;
    expect(deliveredMsg.body).toBe("Hello bot!");
    expect(deliveredMsg.from).toBe("+15551234567");
    expect(deliveredMsg.senderName).toBe("Test User");
    expect(deliveredMsg.chatId).toBe("c1");
    expect(deliveredMsg.sessionKey).toBe("unipile-whatsapp:+15551234567");
  });

  it("skips non-message events", async () => {
    const deliverMock = mock(() => Promise.resolve(null));
    const handler = createWebhookHandler({
      account: mockAccount({ webhookSecret: "" }),
      deliver: deliverMock,
    });

    const payload = JSON.stringify({
      event: "account_connected",
      data: { account_id: "acc-1" },
    });

    const req = createMockReq("POST", payload);
    const res = createMockRes();
    await handler(req, res);

    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
    const body = JSON.parse(res.end.mock.calls[0][0] as string);
    expect(body.skipped).toBe("account_connected");
    expect(deliverMock).not.toHaveBeenCalled();
  });

  it("appends location info to message body", async () => {
    const deliverMock = mock(() => Promise.resolve(null));
    const handler = createWebhookHandler({
      account: mockAccount({ webhookSecret: "" }),
      deliver: deliverMock,
    });

    const payload = JSON.stringify({
      event: "message_received",
      data: {
        message_id: "m1",
        chat_id: "c1",
        text: "I'm here",
        sender: { provider_id: "+15551234567" },
        location: { latitude: 37.7749, longitude: -122.4194, name: "San Francisco" },
      },
    });

    const req = createMockReq("POST", payload);
    const res = createMockRes();
    await handler(req, res);

    await new Promise((r) => setTimeout(r, 50));

    const deliveredMsg = deliverMock.mock.calls[0][0] as any;
    expect(deliveredMsg.body).toContain("San Francisco");
    expect(deliveredMsg.body).toContain("37.7749");
  });
});

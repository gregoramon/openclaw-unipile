import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { listAccountIds, resolveAccount } from "../accounts.js";

describe("listAccountIds", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns empty array when no channel config", () => {
    expect(listAccountIds({})).toEqual([]);
    expect(listAccountIds({ channels: {} })).toEqual([]);
  });

  it('returns ["default"] when apiKey is set in config', () => {
    const cfg = {
      channels: {
        "unipile-whatsapp": { apiKey: "test-key" },
      },
    };
    expect(listAccountIds(cfg)).toEqual(["default"]);
  });

  it('returns ["default"] when UNIPILE_API_KEY env var is set', () => {
    process.env.UNIPILE_API_KEY = "env-key";
    const cfg = {
      channels: {
        "unipile-whatsapp": {},
      },
    };
    expect(listAccountIds(cfg)).toEqual(["default"]);
  });

  it("returns named accounts plus default", () => {
    const cfg = {
      channels: {
        "unipile-whatsapp": {
          apiKey: "test-key",
          accounts: {
            business: { unipileAccountId: "biz123" },
            personal: { unipileAccountId: "per456" },
          },
        },
      },
    };
    const ids = listAccountIds(cfg);
    expect(ids).toContain("default");
    expect(ids).toContain("business");
    expect(ids).toContain("personal");
    expect(ids.length).toBe(3);
  });
});

describe("resolveAccount", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.UNIPILE_API_KEY;
    delete process.env.UNIPILE_BASE_URL;
    delete process.env.UNIPILE_ACCOUNT_ID;
    delete process.env.UNIPILE_WEBHOOK_SECRET;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns defaults when no config or env vars", () => {
    const account = resolveAccount({});
    expect(account.accountId).toBe("default");
    expect(account.enabled).toBe(true);
    expect(account.apiKey).toBe("");
    expect(account.baseUrl).toBe("https://api1.unipile.com:13465");
    expect(account.mode).toBe("webhook");
    expect(account.pollingIntervalMs).toBe(5000);
    expect(account.webhookPath).toBe("/webhook/unipile-whatsapp");
    expect(account.dmPolicy).toBe("allowlist");
    expect(account.rateLimitPerMinute).toBe(30);
    expect(account.typingDurationMs).toBe(1500);
    expect(account.tunnel.provider).toBe("none");
  });

  it("reads from channel config", () => {
    const cfg = {
      channels: {
        "unipile-whatsapp": {
          apiKey: "my-key",
          baseUrl: "https://custom.unipile.com:9999",
          mode: "polling" as const,
          pollingIntervalMs: 10000,
        },
      },
    };
    const account = resolveAccount(cfg);
    expect(account.apiKey).toBe("my-key");
    expect(account.baseUrl).toBe("https://custom.unipile.com:9999");
    expect(account.mode).toBe("polling");
    expect(account.pollingIntervalMs).toBe(10000);
  });

  it("reads from env vars as fallback", () => {
    process.env.UNIPILE_API_KEY = "env-key";
    process.env.UNIPILE_BASE_URL = "https://env.unipile.com";
    process.env.UNIPILE_ACCOUNT_ID = "env-account";
    process.env.UNIPILE_WEBHOOK_SECRET = "env-secret";

    const account = resolveAccount({ channels: { "unipile-whatsapp": {} } });
    expect(account.apiKey).toBe("env-key");
    expect(account.baseUrl).toBe("https://env.unipile.com");
    expect(account.unipileAccountId).toBe("env-account");
    expect(account.webhookSecret).toBe("env-secret");
  });

  it("config overrides env vars", () => {
    process.env.UNIPILE_API_KEY = "env-key";
    const cfg = {
      channels: {
        "unipile-whatsapp": {
          apiKey: "config-key",
        },
      },
    };
    const account = resolveAccount(cfg);
    expect(account.apiKey).toBe("config-key");
  });

  it("resolves named account with overrides", () => {
    const cfg = {
      channels: {
        "unipile-whatsapp": {
          apiKey: "shared-key",
          accounts: {
            business: {
              unipileAccountId: "biz123",
              webhookPath: "/webhook/unipile-business",
              webhookSecret: "biz-secret",
              dmPolicy: "open" as const,
              typingDurationMs: 2000,
            },
          },
        },
      },
    };
    const account = resolveAccount(cfg, "business");
    expect(account.accountId).toBe("business");
    expect(account.apiKey).toBe("shared-key");
    expect(account.unipileAccountId).toBe("biz123");
    expect(account.webhookPath).toBe("/webhook/unipile-business");
    expect(account.webhookSecret).toBe("biz-secret");
    expect(account.dmPolicy).toBe("open");
    expect(account.typingDurationMs).toBe(2000);
  });

  it("parses allowedPhones from string", () => {
    const cfg = {
      channels: {
        "unipile-whatsapp": {
          accounts: {
            default: {
              allowedPhones: "+15551234567, +15559876543",
            },
          },
        },
      },
    };
    const account = resolveAccount(cfg);
    expect(account.allowedPhones).toEqual(["+15551234567", "+15559876543"]);
  });

  it("parses allowedPhones from array", () => {
    const cfg = {
      channels: {
        "unipile-whatsapp": {
          accounts: {
            default: {
              allowedPhones: ["+15551234567", "+15559876543"],
            },
          },
        },
      },
    };
    const account = resolveAccount(cfg);
    expect(account.allowedPhones).toEqual(["+15551234567", "+15559876543"]);
  });
});

/**
 * Unipile REST API client using Node built-in fetch.
 */

import type {
  UnipileApiAccount,
  UnipileApiChat,
  UnipileApiMessage,
  UnipileApiWebhook,
} from "./types.js";

export interface UnipileClientConfig {
  baseUrl: string;
  apiKey: string;
}

export interface UnipileClient {
  fetchAllUnipileAccounts(): Promise<UnipileApiAccount[]>;
  sendUnipileMessage(params: {
    chatId: string;
    text: string;
    typingDuration?: number;
    quoteId?: string;
  }): Promise<{ message_id: string }>;
  sendUnipileMedia(params: {
    chatId: string;
    attachments: { buffer: Buffer; filename: string; contentType: string }[];
    text?: string;
  }): Promise<{ message_id: string }>;
  sendUnipileVoiceMessage(params: {
    chatId: string;
    buffer: Buffer;
    filename: string;
  }): Promise<{ message_id: string }>;
  downloadUnipileAttachment(params: {
    messageId: string;
    attachmentId: string;
  }): Promise<{ buffer: Buffer; contentType: string }>;
  addUnipileReaction(params: {
    messageId: string;
    reaction: string;
  }): Promise<void>;
  fetchRecentMessages(params: {
    chatId: string;
    limit?: number;
    after?: string;
  }): Promise<UnipileApiMessage[]>;
  listUnipileChats(params: {
    accountId?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{ items: UnipileApiChat[]; cursor?: string }>;
  createUnipileWebhook(params: {
    url: string;
    events?: string[];
    headers?: Record<string, string>;
  }): Promise<UnipileApiWebhook>;
  startChat(params: {
    accountId: string;
    attendeeId: string;
    text: string;
    typingDuration?: number;
  }): Promise<{ chat_id: string; message_id: string }>;
  listUnipileWebhooks(): Promise<UnipileApiWebhook[]>;
  deleteUnipileWebhook(webhookId: string): Promise<void>;
}

function buildUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  return `${base}${path}`;
}

export function createUnipileClient(config: UnipileClientConfig): UnipileClient {
  const { baseUrl, apiKey } = config;

  const headers = (): Record<string, string> => ({
    "X-API-KEY": apiKey,
    Accept: "application/json",
  });

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = buildUrl(baseUrl, path);
    const res = await fetch(url, {
      ...init,
      headers: { ...headers(), ...init?.headers },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Unipile API error ${res.status}: ${body}`);
    }
    return res.json() as Promise<T>;
  }

  return {
    async fetchAllUnipileAccounts(): Promise<UnipileApiAccount[]> {
      const accounts: UnipileApiAccount[] = [];
      let cursor: string | undefined;

      do {
        const params = new URLSearchParams();
        if (cursor) params.set("cursor", cursor);
        const path = `/api/v1/accounts${params.size ? `?${params}` : ""}`;
        const res = await request<{ items: UnipileApiAccount[]; cursor?: string }>(path);
        accounts.push(...(res.items ?? []));
        cursor = res.cursor;
      } while (cursor);

      return accounts;
    },

    async sendUnipileMessage(params): Promise<{ message_id: string }> {
      const { chatId, text, typingDuration, quoteId } = params;
      const formData = new FormData();
      formData.set("text", text);
      if (typingDuration) {
        formData.set("typing_duration", String(typingDuration));
      }
      if (quoteId) {
        formData.set("quote_id", quoteId);
      }

      const url = buildUrl(baseUrl, `/api/v1/chats/${chatId}/messages`);
      const res = await fetch(url, {
        method: "POST",
        headers: { "X-API-KEY": apiKey },
        body: formData,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Unipile send message error ${res.status}: ${body}`);
      }
      return res.json() as Promise<{ message_id: string }>;
    },

    async sendUnipileMedia(params): Promise<{ message_id: string }> {
      const { chatId, attachments, text } = params;
      const formData = new FormData();
      if (text) formData.set("text", text);
      for (const att of attachments) {
        formData.append("attachments", new Blob([att.buffer], { type: att.contentType }), att.filename);
      }

      const url = buildUrl(baseUrl, `/api/v1/chats/${chatId}/messages`);
      const res = await fetch(url, {
        method: "POST",
        headers: { "X-API-KEY": apiKey },
        body: formData,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Unipile send media error ${res.status}: ${body}`);
      }
      return res.json() as Promise<{ message_id: string }>;
    },

    async sendUnipileVoiceMessage(params): Promise<{ message_id: string }> {
      const { chatId, buffer, filename } = params;
      const formData = new FormData();
      formData.set("voice_message", new Blob([buffer], { type: "audio/mp4" }), filename);

      const url = buildUrl(baseUrl, `/api/v1/chats/${chatId}/messages`);
      const res = await fetch(url, {
        method: "POST",
        headers: { "X-API-KEY": apiKey },
        body: formData,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Unipile send voice error ${res.status}: ${body}`);
      }
      return res.json() as Promise<{ message_id: string }>;
    },

    async downloadUnipileAttachment(params): Promise<{ buffer: Buffer; contentType: string }> {
      const { messageId, attachmentId } = params;
      const url = buildUrl(baseUrl, `/api/v1/messages/${messageId}/attachments/${attachmentId}`);
      const res = await fetch(url, { headers: { "X-API-KEY": apiKey } });
      if (!res.ok) {
        throw new Error(`Unipile download attachment error ${res.status}`);
      }
      const arrayBuf = await res.arrayBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
      };
    },

    async addUnipileReaction(params): Promise<void> {
      const { messageId, reaction } = params;
      await request(`/api/v1/messages/${messageId}/reaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reaction }),
      });
    },

    async fetchRecentMessages(params): Promise<UnipileApiMessage[]> {
      const { chatId, limit, after } = params;
      const qs = new URLSearchParams();
      if (limit) qs.set("limit", String(limit));
      // `after` must be an ISO 8601 UTC datetime (e.g. 2025-12-31T23:59:59.999Z)
      if (after) qs.set("after", after);
      const path = `/api/v1/chats/${chatId}/messages${qs.size ? `?${qs}` : ""}`;
      const res = await request<{ items?: UnipileApiMessage[] }>(path);
      return res.items ?? [];
    },

    async listUnipileChats(params): Promise<{ items: UnipileApiChat[]; cursor?: string }> {
      const { accountId, limit, cursor } = params;
      const qs = new URLSearchParams();
      if (accountId) qs.set("account_id", accountId);
      if (limit) qs.set("limit", String(limit));
      if (cursor) qs.set("cursor", cursor);
      const path = `/api/v1/chats${qs.size ? `?${qs}` : ""}`;
      return request<{ items: UnipileApiChat[]; cursor?: string }>(path);
    },

    async startChat(params): Promise<{ chat_id: string; message_id: string }> {
      const { accountId, attendeeId, text, typingDuration } = params;
      const formData = new FormData();
      formData.set("account_id", accountId);
      formData.append("attendees_ids", attendeeId);
      formData.set("text", text);
      if (typingDuration) {
        formData.set("typing_duration", String(typingDuration));
      }

      const url = buildUrl(baseUrl, "/api/v1/chats");
      const res = await fetch(url, {
        method: "POST",
        headers: { "X-API-KEY": apiKey },
        body: formData,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Unipile start chat error ${res.status}: ${body}`);
      }
      return res.json() as Promise<{ chat_id: string; message_id: string }>;
    },

    async createUnipileWebhook(params): Promise<UnipileApiWebhook> {
      const { url, events, headers: customHeaders } = params;
      return request<UnipileApiWebhook>("/api/v1/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          source: "messaging",
          events: events ?? ["message_received"],
          headers: customHeaders,
        }),
      });
    },

    async listUnipileWebhooks(): Promise<UnipileApiWebhook[]> {
      const res = await request<{ items?: UnipileApiWebhook[] }>("/api/v1/webhooks");
      return res.items ?? [];
    },

    async deleteUnipileWebhook(webhookId: string): Promise<void> {
      await request(`/api/v1/webhooks/${webhookId}`, { method: "DELETE" });
    },
  };
}

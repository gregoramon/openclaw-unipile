# OpenClaw Unipile WhatsApp Plugin

- Parent repo (OpenClaw core): `/Users/gregoramon/coding/openclaw`

## Project Structure

- `index.ts` — plugin entry point
- `src/types.ts` — type definitions
- `src/constants.ts` — channel constants and defaults
- `src/accounts.ts` — account resolution (config + env vars)
- `src/channel.ts` — main channel plugin (gateway, messaging, config)
- `src/cli.ts` — CLI command tree (`openclaw unipile ...`)
- `src/client.ts` — Unipile API client
- `src/poller.ts` — polling mode implementation
- `src/webhook-handler.ts` — webhook HTTP handler
- `src/security.ts` — security helpers
- `src/runtime.ts` — runtime bridge
- `src/tunnel.ts` — tunnel management (ngrok/tailscale) **TO BE DELETED**
- `test-polling.ts` — manual polling test script
- `src/__tests__/` — unit tests

## Build & Test

- Package manager: **Bun** (`bun install`, `bun test`)
- Test framework: bun:test
- Module system: ESM (`"type": "module"`)
- TypeScript with `.js` import extensions

## Pending Refactor: Drop Tunnels, Add Supabase Relay Mode

### Overview

Replace tunnel support (ngrok/Tailscale) with a Supabase Realtime relay. Instead of exposing the local machine via tunnels, Unipile webhooks hit a Supabase Edge Function which broadcasts via Supabase Realtime, and the local plugin subscribes via outbound WebSocket.

### Architecture

```
Unipile                                         Local machine
   |                                                |
   | POST + x-webhook-secret header                 |
   v                                                |
Supabase Edge Function (Deno)                       |
   | validates secret                               |
   | POST /realtime/v1/api/broadcast                |
   v                                                |
Supabase Realtime Server --- WebSocket (outbound) --> OpenClaw plugin
                                                    (relay.ts subscribes)
```

No database tables needed. Pure pass-through broadcast.

### Changes

#### DELETE: `src/tunnel.ts`
Remove the entire file (225 lines). All ngrok/tailscale tunnel logic is being replaced.

#### CREATE: `src/relay.ts` (~80 lines)
Supabase Realtime relay client.

```ts
export interface RelaySubscription {
  stop: () => void;
}

export async function startRelay(params: {
  config: RelayConfig;
  channelName: string;
  onMessage: (payload: any) => void;
  log?: Logger;
}): Promise<RelaySubscription>
```

- Dynamic `import("@supabase/supabase-js")` so only loaded when relay mode is active
- Connects to Supabase Realtime via `createClient(url, anonKey)`
- Subscribes to broadcast channel `unipile-events`, event `webhook`
- Calls `onMessage(payload)` for each received broadcast
- Returns `{ stop }` that unsubscribes and removes the channel

#### CREATE: `supabase/functions/unipile-webhook/index.ts` (~30 lines)
Edge Function bundled in package so `relay setup` can deploy it.

```ts
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const secret = req.headers.get("x-webhook-secret");
  if (secret !== Deno.env.get("WEBHOOK_SECRET")) {
    return new Response("Unauthorized", { status: 401 });
  }

  const payload = await req.json();

  const channel = supabase.channel("unipile-events");
  await channel.send({
    type: "broadcast",
    event: "webhook",
    payload,
  });
  supabase.removeChannel(channel);

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
```

#### MODIFY: `src/types.ts`

**Remove:**
```ts
export interface TunnelConfig {
  provider: "ngrok" | "tailscale-serve" | "tailscale-funnel" | "none";
  ngrokAuthToken?: string;
  ngrokDomain?: string;
}
```
and
```ts
export interface TunnelResult {
  publicUrl: string;
  stop: () => Promise<void>;
  provider: string;
}
```

**Add:**
```ts
export interface RelayConfig {
  provider: "supabase" | "none";
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}
```

**Update references:**
- `UnipileWhatsAppChannelConfig`: `tunnel?: TunnelConfig` -> `relay?: RelayConfig`
- `ResolvedUnipileAccount`: `tunnel: TunnelConfig` -> `relay: RelayConfig`
- `ResolvedUnipileAccount.mode`: `"webhook" | "polling"` -> `"webhook" | "polling" | "relay"`
- `UnipileWhatsAppChannelConfig.mode`: `"webhook" | "polling"` -> `"webhook" | "polling" | "relay"`

#### MODIFY: `src/constants.ts`

Add relay env var names:
```ts
export const ENV_SUPABASE_URL = "SUPABASE_URL";
export const ENV_SUPABASE_ANON_KEY = "SUPABASE_ANON_KEY";
```

#### MODIFY: `src/accounts.ts`

Line 80: `tunnel: channelCfg.tunnel ?? { provider: "none" }` changes to:
```ts
relay: {
  provider: channelCfg.relay?.provider ?? "none",
  supabaseUrl: channelCfg.relay?.supabaseUrl ?? process.env[ENV_SUPABASE_URL] ?? "",
  supabaseAnonKey: channelCfg.relay?.supabaseAnonKey ?? process.env[ENV_SUPABASE_ANON_KEY] ?? "",
},
```

Also add imports for `ENV_SUPABASE_URL` and `ENV_SUPABASE_ANON_KEY` from constants.

#### MODIFY: `src/channel.ts`

**Remove:**
- `import { startTunnel } from "./tunnel.js";`
- `TunnelResult` from type imports
- Lines 355-371 (tunnel block in webhook mode): the `if (account.tunnel.provider !== "none")` block and `tunnelResult` variable

**Add relay mode** as a third branch in `gateway.startAccount` (between polling and webhook):
```ts
if (account.mode === "polling") {
  // ... existing polling logic (lines 332-348)
} else if (account.mode === "relay") {
  // Start Supabase Realtime subscription
  const { startRelay } = await import("./relay.js");
  const relay = await startRelay({
    config: account.relay,
    channelName: "unipile-events",
    onMessage: (payload) => {
      const handler = createWebhookHandler({ account, deliver: deliverMessage, log });
      // Process the payload directly (no HTTP req/res needed)
      handler.processPayload(payload);
    },
    log,
  });
  cleanupFns.push(() => relay.stop());
} else {
  // webhook mode -- direct HTTP, requires public URL
  // ... existing webhook logic (minus tunnel block)
}
```

**Note on relay onMessage:** The relay receives the raw webhook payload from Supabase broadcast. The webhook-handler's `processPayload` method needs to be extracted or the handler refactored to accept raw payloads directly. Alternatively, just call the deliver callback directly after minimal validation:

```ts
} else if (account.mode === "relay") {
  const { startRelay } = await import("./relay.js");
  const webhookHandler = createWebhookHandler({ account, deliver: deliverMessage, log });
  const relay = await startRelay({
    config: account.relay,
    channelName: "unipile-events",
    onMessage: (payload) => webhookHandler.handlePayload(payload),
    log,
  });
  cleanupFns.push(() => relay.stop());
}
```

This requires adding a `handlePayload(payload)` method to the webhook handler that processes the raw JSON payload without HTTP request/response objects. This is a simple extract: take the body-parsing + delivery logic from the existing HTTP handler and expose it as a standalone function.

#### MODIFY: `src/cli.ts`

**Remove:**
- `import { startTunnel } from "./tunnel.js";`
- `--tunnel <provider>` option from `webhooks register` command (line 132)
- Tunnel block in the register action (lines 147-159): the `if (options.tunnel)` block

**Add `relay` subcommand group** under the `unipile` root command:
```
openclaw unipile relay
  setup [--account-id]       Deploy Supabase Edge Function + register webhook
  status [--account-id]      Check relay connection status
```

**`relay setup` flow:**
1. Check if `supabase` CLI is installed (detect via `which supabase`)
2. If not installed, detect available package manager:
   - `brew` -> `brew install supabase/tap/supabase`
   - Fallback -> `npx supabase ...`
3. Check if Supabase project is linked (`supabase status`)
4. Generate random webhook secret (`crypto.randomBytes(32).toString("hex")`)
5. Copy Edge Function from package's `supabase/functions/` to project's `supabase/functions/`
6. Deploy: `supabase functions deploy unipile-webhook --no-verify-jwt`
7. Set secret: `supabase secrets set WEBHOOK_SECRET=<secret>`
8. Get project URL from `supabase status` output
9. Register Unipile webhook pointing to `<project-url>/functions/v1/unipile-webhook` with header `x-webhook-secret: <secret>`
10. Print config snippet for `openclaw.json`
11. If Supabase CLI is NOT available: print the Edge Function code + manual deployment instructions

#### MODIFY: `package.json`

Add optional peer dependency for `@supabase/supabase-js`:
```json
{
  "peerDependencies": {
    "@supabase/supabase-js": "^2.0.0"
  },
  "peerDependenciesMeta": {
    "@supabase/supabase-js": {
      "optional": true
    }
  }
}
```

#### MODIFY: Test files

All files with `tunnel: { provider: "none" }` in mock accounts change to `relay: { provider: "none" }`:

- `src/__tests__/accounts.test.ts`:
  - Line 81: `expect(account.tunnel.provider).toBe("none")` -> `expect(account.relay.provider).toBe("none")`
- `src/__tests__/poller.test.ts`:
  - Line 15: `tunnel: { provider: "none" }` -> `relay: { provider: "none" }`
- `src/__tests__/webhook-handler.test.ts`:
  - Line 15: `tunnel: { provider: "none" }` -> `relay: { provider: "none" }`
- `test-polling.ts`:
  - Line 26: `tunnel: { provider: "none" }` -> `relay: { provider: "none" }`

### Files Summary

| File | Action | Lines changed (est.) |
|------|--------|---------------------|
| `src/tunnel.ts` | DELETE | -225 |
| `src/relay.ts` | CREATE | +80 |
| `supabase/functions/unipile-webhook/index.ts` | CREATE | +30 |
| `src/types.ts` | MODIFY | ~15 |
| `src/constants.ts` | MODIFY | ~5 |
| `src/accounts.ts` | MODIFY | ~10 |
| `src/channel.ts` | MODIFY | ~25 |
| `src/cli.ts` | MODIFY | ~80 |
| `package.json` | MODIFY | ~8 |
| `src/__tests__/*.test.ts` | MODIFY | ~10 |
| `test-polling.ts` | MODIFY | ~2 |

### Verification

1. `bun test` -- all existing tests pass after tunnel->relay rename
2. Deploy Edge Function to a test Supabase project
3. Run `openclaw unipile relay setup` -- verify it deploys and registers webhook
4. Set `mode: "relay"` in test config
5. Send a WhatsApp message -> verify it arrives via Supabase Realtime in <1s

### Config Examples

**Polling mode (default, zero config):**
```json
{
  "channels": {
    "unipile-whatsapp": {
      "apiKey": "...",
      "mode": "polling"
    }
  }
}
```

**Relay mode (real-time, recommended):**
```json
{
  "channels": {
    "unipile-whatsapp": {
      "apiKey": "...",
      "mode": "relay",
      "relay": {
        "provider": "supabase",
        "supabaseUrl": "https://xyz.supabase.co",
        "supabaseAnonKey": "eyJ..."
      }
    }
  }
}
```

**Direct webhook mode (cloud deployments with public URL):**
```json
{
  "channels": {
    "unipile-whatsapp": {
      "apiKey": "...",
      "mode": "webhook",
      "webhookPublicUrl": "https://my-server.com"
    }
  }
}
```

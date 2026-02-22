/**
 * Supabase Realtime relay client.
 * Subscribes to broadcast events forwarded by the Supabase Edge Function.
 */

import type { RelayConfig } from "./types.js";

type Logger = {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
};

export interface RelaySubscription {
  stop: () => void;
}

export async function startRelay(params: {
  config: RelayConfig;
  channelName: string;
  onMessage: (payload: any) => void;
  log?: Logger;
}): Promise<RelaySubscription> {
  const { config, channelName, onMessage, log } = params;

  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    throw new Error(
      "Relay mode requires supabaseUrl and supabaseAnonKey. " +
        "Set them in config (relay.supabaseUrl / relay.supabaseAnonKey) or via SUPABASE_URL / SUPABASE_ANON_KEY env vars.",
    );
  }

  // Dynamic import so supabase-js is only loaded when relay mode is active
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);

  const channel = supabase.channel(channelName);

  channel
    .on("broadcast", { event: "webhook" }, (message) => {
      log?.info("Relay received broadcast event");
      try {
        onMessage(message.payload);
      } catch (err) {
        log?.error("Error processing relay message", err);
      }
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        log?.info(`Relay subscribed to channel: ${channelName}`);
      } else if (status === "CLOSED") {
        log?.warn(`Relay channel closed: ${channelName}`);
      } else if (status === "CHANNEL_ERROR") {
        log?.error(`Relay channel error: ${channelName}`);
      }
    });

  return {
    stop: () => {
      log?.info("Stopping relay subscription");
      supabase.removeChannel(channel);
    },
  };
}

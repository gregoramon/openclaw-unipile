/**
 * Plugin runtime singleton.
 * Stores the PluginRuntime from api.runtime (set during register()).
 */

import type { PluginRuntime } from "openclaw/plugin-sdk";

let runtime: PluginRuntime | null = null;

export function setUnipileRuntime(r: PluginRuntime): void {
  runtime = r;
}

export function getUnipileRuntime(): PluginRuntime {
  if (!runtime) {
    throw new Error("Unipile runtime not initialized - plugin not registered");
  }
  return runtime;
}

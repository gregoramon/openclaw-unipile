import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { emptyPluginConfigSchema } from "openclaw/plugin-sdk";
import { createUnipileWhatsAppPlugin } from "./src/channel.js";
import { registerUnipiletCli } from "./src/cli.js";
import { setUnipileRuntime } from "./src/runtime.js";

const plugin = {
  id: "unipile-whatsapp",
  name: "WhatsApp (Unipile)",
  description: "Unipile WhatsApp channel plugin for OpenClaw",
  configSchema: emptyPluginConfigSchema(),
  register(api: OpenClawPluginApi) {
    setUnipileRuntime(api.runtime);
    api.registerChannel({ plugin: createUnipileWhatsAppPlugin() });
    api.registerCli(
      ({ program }) =>
        registerUnipiletCli({
          program,
          config: api.config,
          logger: api.logger,
        }),
      { commands: ["unipile"] },
    );
  },
};

export default plugin;

/**
 * Tunnel management for exposing the webhook server.
 * Supports ngrok and Tailscale serve/funnel.
 */

import { spawn, execFile } from "node:child_process";
import type { TunnelConfig, TunnelResult } from "./types.js";

type Logger = {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
};

async function runCommand(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${cmd} failed: ${stderr || stdout || err.message}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function getTailscaleDnsName(): Promise<string> {
  const stdout = await runCommand("tailscale", ["status", "--json"]);
  const status = JSON.parse(stdout);
  const self = status.Self;
  if (!self?.DNSName) {
    throw new Error("Could not get Tailscale DNS name");
  }
  // DNSName ends with a dot, strip it
  return self.DNSName.replace(/\.$/, "");
}

export async function startNgrokTunnel(config: {
  port: number;
  path: string;
  authToken?: string;
  domain?: string;
  log?: Logger;
}): Promise<TunnelResult> {
  if (config.authToken) {
    await runCommand("ngrok", ["config", "add-authtoken", config.authToken]);
  }

  const args = ["http", String(config.port), "--log", "stdout", "--log-format", "json"];
  if (config.domain) {
    args.push("--domain", config.domain);
  }

  return new Promise((resolve, reject) => {
    const proc = spawn("ngrok", args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let resolved = false;
    let publicUrl: string | null = null;
    let outputBuffer = "";

    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        proc.kill("SIGTERM");
        reject(new Error("ngrok startup timed out (30s)"));
      }
    }, 30000);

    const processLine = (line: string) => {
      try {
        const log = JSON.parse(line);
        if (log.msg === "started tunnel" && log.url) {
          publicUrl = log.url;
        }
        if (log.addr && log.url && !publicUrl) {
          publicUrl = log.url;
        }
        if (publicUrl && !resolved) {
          resolved = true;
          clearTimeout(timeout);
          const fullUrl = publicUrl + config.path;
          config.log?.info(`ngrok tunnel active: ${fullUrl}`);
          resolve({
            publicUrl: fullUrl,
            provider: "ngrok",
            stop: async () => {
              proc.kill("SIGTERM");
              await new Promise<void>((res) => {
                proc.on("close", () => res());
                setTimeout(res, 2000);
              });
            },
          });
        }
      } catch {
        // Not JSON
      }
    };

    proc.stdout!.on("data", (data: Buffer) => {
      outputBuffer += data.toString();
      const lines = outputBuffer.split("\n");
      outputBuffer = lines.pop() || "";
      for (const line of lines) {
        if (line.trim()) processLine(line);
      }
    });

    proc.stderr!.on("data", (data: Buffer) => {
      const msg = data.toString();
      if (msg.includes("ERR_NGROK") && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(new Error(`ngrok error: ${msg}`));
      }
    });

    proc.on("error", (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(new Error(`Failed to start ngrok: ${err.message}`));
      }
    });

    proc.on("close", (code) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(new Error(`ngrok exited unexpectedly with code ${code}`));
      }
    });
  });
}

export async function startTailscaleTunnel(config: {
  mode: "serve" | "funnel";
  port: number;
  path: string;
  log?: Logger;
}): Promise<TunnelResult> {
  const dnsName = await getTailscaleDnsName();
  const path = config.path.startsWith("/") ? config.path : `/${config.path}`;
  const localUrl = `http://127.0.0.1:${config.port}${path}`;

  return new Promise((resolve, reject) => {
    const proc = spawn("tailscale", [config.mode, "--bg", "--yes", "--set-path", path, localUrl], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timeout = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error(`Tailscale ${config.mode} timed out`));
    }, 10000);

    proc.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        const publicUrl = `https://${dnsName}${path}`;
        config.log?.info(`Tailscale ${config.mode} active: ${publicUrl}`);
        resolve({
          publicUrl,
          provider: `tailscale-${config.mode}`,
          stop: async () => {
            await new Promise<void>((res) => {
              const stopProc = spawn("tailscale", [config.mode, "off", path], {
                stdio: "ignore",
              });
              const stopTimeout = setTimeout(() => {
                stopProc.kill("SIGKILL");
                res();
              }, 5000);
              stopProc.on("close", () => {
                clearTimeout(stopTimeout);
                res();
              });
            });
          },
        });
      } else {
        reject(new Error(`Tailscale ${config.mode} failed with code ${code}`));
      }
    });

    proc.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

export async function startTunnel(
  config: TunnelConfig & { port: number; path: string },
  log?: Logger,
): Promise<TunnelResult | null> {
  switch (config.provider) {
    case "ngrok":
      return startNgrokTunnel({
        port: config.port,
        path: config.path,
        authToken: config.ngrokAuthToken,
        domain: config.ngrokDomain,
        log,
      });
    case "tailscale-serve":
      return startTailscaleTunnel({ mode: "serve", port: config.port, path: config.path, log });
    case "tailscale-funnel":
      return startTailscaleTunnel({ mode: "funnel", port: config.port, path: config.path, log });
    default:
      return null;
  }
}

export async function isNgrokAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("ngrok", ["version"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    proc.on("close", (code) => resolve(code === 0));
    proc.on("error", () => resolve(false));
  });
}

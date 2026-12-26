// OpenCode provider adapter.
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AdapterCapabilities, AdapterHealth, AgentAdapter } from "@loopmind/adapter-sdk";
import {
  AGENT_EVENT_SCHEMA_VERSION,
  CAPTURE_POLICY_VERSION,
  type AgentEvent,
} from "@loopmind/event-protocol";

// OpenCode resolves plugin specifiers as node module imports; this must
// match a subpath exported by this package's package.json.
const PLUGIN_SPECIFIER = "@loopmind/adapter-opencode/plugin";

interface OpencodeConfig {
  plugin?: Array<string | [string, Record<string, unknown>]>;
  [key: string]: unknown;
}

function configPath(repoRoot: string): string {
  return join(repoRoot, "opencode.jsonc");
}

async function readConfig(repoRoot: string): Promise<OpencodeConfig | null> {
  try {
    const raw = await readFile(configPath(repoRoot), "utf8");
    return JSON.parse(raw) as OpencodeConfig;
  } catch {
    return null;
  }
}

function hasPluginEntry(plugins: OpencodeConfig["plugin"]): boolean {
  if (!plugins) return false;
  return plugins.some((entry) => (typeof entry === "string" ? entry : entry[0]) === PLUGIN_SPECIFIER);
}

export class OpencodeAdapter implements AgentAdapter {
  readonly id = "opencode";

  async detect(): Promise<boolean> {
    const config = await readConfig(process.cwd());
    return config !== null;
  }

  async install(): Promise<void> {
    const root = process.cwd();
    const config = (await readConfig(root)) ?? {};
    const plugins = config.plugin ?? [];
    if (!hasPluginEntry(plugins)) {
      plugins.push(PLUGIN_SPECIFIER);
    }
    config.plugin = plugins;
    await writeFile(configPath(root), JSON.stringify(config, null, 2));
  }

  async uninstall(): Promise<void> {
    const root = process.cwd();
    const config = await readConfig(root);
    if (!config?.plugin) return;
    config.plugin = config.plugin.filter(
      (entry) => (typeof entry === "string" ? entry : entry[0]) !== PLUGIN_SPECIFIER,
    );
    await writeFile(configPath(root), JSON.stringify(config, null, 2));
  }

  getCapabilities(): AdapterCapabilities {
    return {
      promptCapture: true,
      toolCallCapture: true,
      toolResultCapture: true,
      promptInjection: false,
      mcpSupport: true,
      sessionLifecycle: true,
    };
  }

  normalizeEvent(input: unknown): AgentEvent | null {
    if (typeof input !== "object" || input === null) return null;
    const raw = input as Record<string, unknown>;

    const base = {
      schemaVersion: AGENT_EVENT_SCHEMA_VERSION,
      eventId: randomUUID(),
      provider: "opencode" as const,
      repoRoot: typeof raw.directory === "string" ? raw.directory : process.cwd(),
      projectId: typeof raw.projectId === "string" ? raw.projectId : "",
      timestamp: new Date().toISOString(),
      capturePolicyVersion: CAPTURE_POLICY_VERSION,
    };

    switch (raw.type) {
      case "session.created": {
        const sessionId = extractSessionId(raw, "properties.info.id");
        if (!sessionId) return null;
        return { ...base, sessionId, eventType: "session_start", payload: raw };
      }
      case "session.deleted": {
        const sessionId = extractSessionId(raw, "properties.info.id");
        if (!sessionId) return null;
        return { ...base, sessionId, eventType: "session_end", payload: raw };
      }
      case "session.error": {
        const sessionId = extractSessionId(raw, "properties.sessionID") ?? "";
        return { ...base, sessionId, eventType: "verification", resultStatus: "error", payload: raw };
      }
      case "tool.execute.before": {
        const props = raw.properties as Record<string, unknown> | undefined;
        if (!props || typeof props.sessionID !== "string" || typeof props.tool !== "string") return null;
        return {
          ...base,
          sessionId: props.sessionID,
          eventType: "tool_call",
          toolName: props.tool,
          payload: raw,
        };
      }
      case "tool.execute.after": {
        const props = raw.properties as Record<string, unknown> | undefined;
        if (!props || typeof props.sessionID !== "string" || typeof props.tool !== "string") return null;
        return {
          ...base,
          sessionId: props.sessionID,
          eventType: "tool_result",
          toolName: props.tool,
          resultStatus: "success",
          payload: raw,
        };
      }
      case "chat.message": {
        const props = raw.properties as Record<string, unknown> | undefined;
        if (!props || typeof props.sessionID !== "string") return null;
        return { ...base, sessionId: props.sessionID, eventType: "prompt", payload: raw };
      }
      default:
        return null;
    }
  }

  async validateInstallation(): Promise<AdapterHealth> {
    const config = await readConfig(process.cwd());
    const warnings: string[] = [];
    if (!config) {
      warnings.push("opencode.jsonc not found in project root");
    }
    const installed = config !== null && hasPluginEntry(config.plugin);
    if (config !== null && !installed) {
      warnings.push("Loopmind plugin entry missing from opencode.jsonc");
    }
    return { installed, compatible: true, warnings };
  }
}

function extractSessionId(raw: Record<string, unknown>, path: string): string | null {
  const parts = path.split(".");
  let node: unknown = raw;
  for (const part of parts) {
    if (typeof node !== "object" || node === null) return null;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : null;
}

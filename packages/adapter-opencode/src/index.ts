// OpenCode provider adapter.
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AdapterCapabilities, AdapterHealth, AgentAdapter } from "@loopmind/adapter-sdk";
import {
  AGENT_EVENT_SCHEMA_VERSION,
  CAPTURE_POLICY_VERSION,
  type AgentEvent,
} from "@loopmind/event-protocol";

// OpenCode 2's `plugins` config entries only support bare npm package
// names (which it tries to `npm install` from the public registry) or
// local directory paths; it does not support package subpath specifiers,
// and this package isn't published, so install() must write this
// package's own absolute directory path.
const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url));

interface OpencodeConfig {
  plugins?: string[];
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

function hasPluginEntry(plugins: OpencodeConfig["plugins"]): boolean {
  if (!plugins) return false;
  return plugins.some((entry) => entry === PACKAGE_ROOT);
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
    const plugins = config.plugins ?? [];
    if (!hasPluginEntry(plugins)) {
      plugins.push(PACKAGE_ROOT);
    }
    config.plugins = plugins;
    await writeFile(configPath(root), JSON.stringify(config, null, 2));
  }

  async uninstall(): Promise<void> {
    const root = process.cwd();
    const config = await readConfig(root);
    if (!config?.plugins) return;
    config.plugins = config.plugins.filter((entry) => entry !== PACKAGE_ROOT);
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
        const toolInput =
          typeof props.input === "object" && props.input !== null ? (props.input as Record<string, unknown>) : undefined;
        const file = toolInput ? extractFilePath(toolInput) : undefined;
        return {
          ...base,
          sessionId: props.sessionID,
          eventType: "tool_call",
          toolName: props.tool,
          ...(toolInput ? { arguments: toolInput } : {}),
          payload: file ? { ...raw, file } : raw,
        };
      }
      case "tool.execute.after": {
        const props = raw.properties as Record<string, unknown> | undefined;
        if (!props || typeof props.sessionID !== "string" || typeof props.tool !== "string") return null;
        const resultStatus = props.status === "error" ? "error" : props.status === "completed" ? "success" : "unknown";
        return {
          ...base,
          sessionId: props.sessionID,
          eventType: "tool_result",
          toolName: props.tool,
          resultStatus,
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
    const installed = config !== null && hasPluginEntry(config.plugins);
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

const FILE_PATH_KEYS = ["path", "filePath", "file"];

function extractFilePath(toolInput: Record<string, unknown>): string | undefined {
  for (const key of FILE_PATH_KEYS) {
    const value = toolInput[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

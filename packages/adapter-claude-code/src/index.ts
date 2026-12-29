// Claude Code provider adapter: records its hook events in the common trace format, and connects by writing hooks
// into the project's .claude/settings.local.json (personal, not committed).
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { AdapterCapabilities, AdapterHealth, AgentAdapter } from "@loopmind/adapter-sdk";
import { AGENT_EVENT_SCHEMA_VERSION, CAPTURE_POLICY_VERSION, type AgentEvent, type TokenUsage } from "@loopmind/event-protocol";

export { claudeDialect, runHook } from "./dialect.js";
export { sessionUsage } from "./transcript.js";

/** Claude Code tool names mapped to the names the rest of Loopmind (synthesis, dashboard) already understands. */
const TOOL_NAMES: Record<string, string> = {
  Bash: "shell", Edit: "edit", MultiEdit: "edit", NotebookEdit: "edit", Write: "write", Read: "read", Grep: "grep", Glob: "glob", LS: "list",
};

export const HOOK_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "SessionEnd"] as const;
/** Marks hook commands Loopmind wrote, so uninstall removes only those. */
export const HOOK_MARKER = "LOOPMIND_HOOK=1";

interface Settings {
  hooks?: Record<string, Array<{ matcher?: string; hooks: Array<{ type: string; command: string }> }>>;
  [key: string]: unknown;
}

const settingsPath = (root: string) => join(root, ".claude", "settings.local.json");

async function readSettings(root: string): Promise<Settings | null> {
  try {
    return JSON.parse(await readFile(settingsPath(root), "utf8")) as Settings;
  } catch {
    return null;
  }
}

const isOurs = (command: string) => command.includes(HOOK_MARKER);
const exists = (path: string) => stat(path).then(() => true, () => false);

/** Reads the arguments Loopmind keeps for a tool call, in the shape synthesis expects. */
function mapArguments(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  const path = typeof input.file_path === "string" ? input.file_path : typeof input.notebook_path === "string" ? input.notebook_path : undefined;
  switch (tool) {
    case "Edit":
      return { path, oldString: input.old_string, newString: input.new_string };
    case "MultiEdit": {
      const first = Array.isArray(input.edits) ? (input.edits[0] as Record<string, unknown> | undefined) : undefined;
      return { path, oldString: first?.old_string, newString: first?.new_string, editCount: Array.isArray(input.edits) ? input.edits.length : 1 };
    }
    case "Write":
    case "Read":
    case "NotebookEdit":
      return { path };
    case "Bash":
      return { command: input.command };
    case "Grep":
      return { pattern: input.pattern, ...(typeof input.path === "string" ? { path: input.path } : {}) };
    case "Glob":
      return { pattern: input.pattern };
    default:
      return input;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export interface ClaudeCodeOptions {
  /** The command that runs the hook entry point; the agent and event name are appended. For example `node /path/to/cli/dist/hook.js`. */
  hookCommand?: string;
}

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly id = "claude-code";
  private readonly hookCommand: string;

  constructor(options: ClaudeCodeOptions = {}) {
    this.hookCommand = options.hookCommand ?? "loopmind-hook";
  }

  async detect(): Promise<boolean> {
    const root = process.cwd();
    return (await exists(join(root, ".claude"))) || (await exists(join(root, "CLAUDE.md")));
  }

  async install(): Promise<void> {
    const root = process.cwd();
    const settings = (await readSettings(root)) ?? {};
    const hooks = settings.hooks ?? {};
    for (const event of HOOK_EVENTS) {
      const entries = (hooks[event] ?? []).filter((entry) => !entry.hooks.some((h) => isOurs(h.command)));
      const needsMatcher = event === "PreToolUse" || event === "PostToolUse" || event === "PostToolUseFailure";
      entries.push({ ...(needsMatcher ? { matcher: "*" } : {}), hooks: [{ type: "command", command: `${HOOK_MARKER} ${this.hookCommand} claude ${event}` }] });
      hooks[event] = entries;
    }
    settings.hooks = hooks;
    await mkdir(join(root, ".claude"), { recursive: true });
    await writeFile(settingsPath(root), JSON.stringify(settings, null, 2) + "\n");
  }

  async uninstall(): Promise<void> {
    const root = process.cwd();
    const settings = await readSettings(root);
    if (!settings?.hooks) return;
    for (const event of Object.keys(settings.hooks)) {
      const kept = settings.hooks[event]!.filter((entry) => !entry.hooks.some((h) => isOurs(h.command)));
      if (kept.length > 0) settings.hooks[event] = kept;
      else delete settings.hooks[event];
    }
    if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    await writeFile(settingsPath(root), JSON.stringify(settings, null, 2) + "\n");
  }

  getCapabilities(): AdapterCapabilities {
    return { promptCapture: true, toolCallCapture: true, toolResultCapture: true, promptInjection: true, mcpSupport: true, sessionLifecycle: true };
  }

  normalizeEvent(input: unknown): AgentEvent | null {
    if (typeof input !== "object" || input === null) return null;
    const raw = input as Record<string, unknown>;
    const sessionId = typeof raw.session_id === "string" ? raw.session_id : undefined;
    const hook = raw.hook_event_name;
    if (!sessionId || typeof hook !== "string") return null;

    const repoRoot = typeof raw.directory === "string" ? raw.directory : typeof raw.cwd === "string" ? raw.cwd : process.cwd();
    const base = {
      schemaVersion: AGENT_EVENT_SCHEMA_VERSION,
      eventId: randomUUID(),
      provider: "claude" as const,
      sessionId,
      repoRoot,
      projectId: "",
      timestamp: new Date().toISOString(),
      capturePolicyVersion: CAPTURE_POLICY_VERSION,
    };

    const tool = typeof raw.tool_name === "string" ? raw.tool_name : undefined;
    const toolName = tool ? (TOOL_NAMES[tool] ?? tool.toLowerCase()) : undefined;
    const toolInput = typeof raw.tool_input === "object" && raw.tool_input !== null ? (raw.tool_input as Record<string, unknown>) : {};

    switch (hook) {
      case "SessionStart":
        return { ...base, eventType: "session_start", payload: { source: raw.source } };
      case "SessionEnd":
        return { ...base, eventType: "session_end", payload: { reason: raw.reason } };
      case "UserPromptSubmit":
        return { ...base, eventType: "prompt", payload: { text: typeof raw.prompt === "string" ? raw.prompt : "" } };
      case "PreToolUse": {
        if (!tool || !toolName) return null;
        const args = mapArguments(tool, toolInput);
        const path = typeof args.path === "string" ? args.path : undefined;
        const file = path !== undefined && !isDirectory(resolve(repoRoot, path)) ? path : undefined;
        return { ...base, eventType: "tool_call", toolName, arguments: args, payload: file ? { file } : {} };
      }
      case "PostToolUse":
      case "PostToolUseFailure": {
        if (!toolName) return null;
        const response = typeof raw.tool_response === "object" && raw.tool_response !== null ? (raw.tool_response as Record<string, unknown>) : {};
        const failed = hook === "PostToolUseFailure" || response.interrupted === true || response.is_error === true;
        const reported = typeof response.exit_code === "number" ? response.exit_code : typeof response.exitCode === "number" ? response.exitCode : undefined;
        // A shell call that ran and succeeded exits 0; Claude Code reports a non-zero exit as a failed tool call.
        const exitCode = toolName === "shell" ? (reported ?? (failed ? 1 : 0)) : undefined;
        return { ...base, eventType: "tool_result", toolName, resultStatus: failed || (exitCode !== undefined && exitCode !== 0) ? "error" : "success", ...(exitCode !== undefined ? { exitCode } : {}), payload: {} };
      }
      case "Stop": {
        const usage = raw.tokenUsage as TokenUsage | undefined;
        return { ...base, eventType: "session_checkpoint", ...(usage ? { tokenUsage: usage } : {}), payload: {} };
      }
      case "loopmind.recall": {
        if (typeof raw.procedureId !== "string") return null;
        return { ...base, eventType: "recall", payload: { procedureId: raw.procedureId } };
      }
      default:
        return null;
    }
  }

  async validateInstallation(): Promise<AdapterHealth> {
    const settings = await readSettings(process.cwd());
    const warnings: string[] = [];
    const present = HOOK_EVENTS.filter((event) => settings?.hooks?.[event]?.some((entry) => entry.hooks.some((h) => isOurs(h.command))));
    if (present.length === 0) warnings.push("Loopmind hooks are missing from .claude/settings.local.json");
    else if (present.length < HOOK_EVENTS.length) warnings.push(`Only ${present.length} of ${HOOK_EVENTS.length} Loopmind hooks are installed; run \`loopmind install\` again`);
    return { installed: present.length === HOOK_EVENTS.length, compatible: true, warnings };
  }
}

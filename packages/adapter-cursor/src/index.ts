// Cursor provider adapter: records Cursor hook events in the common trace format, and connects by writing hooks into
// the project's .cursor/hooks.json. It registers only observing hooks (never `preToolUse`, which gates the action),
// so it cannot block or change anything the agent does.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AdapterCapabilities, AdapterHealth, AgentAdapter } from "@loopmind/adapter-sdk";
import { AGENT_EVENT_SCHEMA_VERSION, CAPTURE_POLICY_VERSION, type AgentEvent } from "@loopmind/event-protocol";

export { cursorDialect, runHook } from "./dialect.js";

/** Cursor's own event names that Loopmind listens to. */
export const HOOK_EVENTS = ["sessionStart", "beforeSubmitPrompt", "postToolUse", "postToolUseFailure", "stop", "sessionEnd"] as const;
export const HOOK_MARKER = "LOOPMIND_HOOK=1";

const TOOL_NAMES: Record<string, string> = { Shell: "shell", Write: "write", Read: "read", Grep: "grep", Delete: "delete", Task: "task" };

interface HooksFile {
  version?: number;
  hooks?: Record<string, Array<{ command: string; [key: string]: unknown }>>;
  [key: string]: unknown;
}

const hooksPath = (root: string) => join(root, ".cursor", "hooks.json");
const isOurs = (command: string) => command.includes(HOOK_MARKER);
const exists = (path: string) => stat(path).then(() => true, () => false);

async function readHooks(root: string): Promise<HooksFile | null> {
  try {
    return JSON.parse(await readFile(hooksPath(root), "utf8")) as HooksFile;
  } catch {
    return null;
  }
}

/** The exit code in a Shell tool's `tool_output`, which is a JSON string like `{"exitCode":0,"stdout":"..."}`. */
export function exitCodeOf(output: unknown): number | undefined {
  let value = output;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (typeof value !== "object" || value === null) return undefined;
  const r = value as Record<string, unknown>;
  for (const key of ["exitCode", "exit_code", "code"]) if (typeof r[key] === "number") return r[key] as number;
  return undefined;
}

export interface CursorOptions {
  /** The command that runs the hook entry point; the agent and event name are appended. */
  hookCommand?: string;
}

export class CursorAdapter implements AgentAdapter {
  readonly id = "cursor";
  private readonly hookCommand: string;

  constructor(options: CursorOptions = {}) {
    this.hookCommand = options.hookCommand ?? "loopmind-hook";
  }

  async detect(): Promise<boolean> {
    return exists(join(process.cwd(), ".cursor"));
  }

  async install(): Promise<void> {
    const root = process.cwd();
    const file = (await readHooks(root)) ?? {};
    file.version ??= 1;
    const hooks = file.hooks ?? {};
    for (const event of HOOK_EVENTS) {
      const entries = (hooks[event] ?? []).filter((entry) => !isOurs(entry.command));
      entries.push({ command: `${HOOK_MARKER} ${this.hookCommand} cursor ${event}`, timeout: 30 });
      hooks[event] = entries;
    }
    file.hooks = hooks;
    await mkdir(join(root, ".cursor"), { recursive: true });
    await writeFile(hooksPath(root), JSON.stringify(file, null, 2) + "\n");
  }

  async uninstall(): Promise<void> {
    const root = process.cwd();
    const file = await readHooks(root);
    if (!file?.hooks) return;
    for (const event of Object.keys(file.hooks)) {
      const kept = file.hooks[event]!.filter((entry) => !isOurs(entry.command));
      if (kept.length > 0) file.hooks[event] = kept;
      else delete file.hooks[event];
    }
    await writeFile(hooksPath(root), JSON.stringify(file, null, 2) + "\n");
  }

  getCapabilities(): AdapterCapabilities {
    // Cursor can take extra context after a tool result, but gives no token counts, so savings there are not measured.
    return { promptCapture: true, toolCallCapture: true, toolResultCapture: true, promptInjection: true, mcpSupport: true, sessionLifecycle: true };
  }

  normalizeEvent(input: unknown): AgentEvent | null {
    if (typeof input !== "object" || input === null) return null;
    const raw = input as Record<string, unknown>;
    const sessionId = typeof raw.conversation_id === "string" ? raw.conversation_id : typeof raw.session_id === "string" ? raw.session_id : undefined;
    const hook = raw.hook_event_name;
    if (!sessionId || typeof hook !== "string") return null;

    const roots = raw.workspace_roots;
    const repoRoot = typeof raw.directory === "string" ? raw.directory : Array.isArray(roots) && typeof roots[0] === "string" ? roots[0] : process.cwd();
    const base = {
      schemaVersion: AGENT_EVENT_SCHEMA_VERSION,
      eventId: randomUUID(),
      provider: "cursor" as const,
      sessionId,
      repoRoot,
      projectId: "",
      timestamp: new Date().toISOString(),
      capturePolicyVersion: CAPTURE_POLICY_VERSION,
    };

    const tool = typeof raw.tool_name === "string" ? raw.tool_name : undefined;
    const toolName = tool ? (TOOL_NAMES[tool] ?? tool.toLowerCase()) : undefined;
    const args = typeof raw.tool_input === "object" && raw.tool_input !== null ? (raw.tool_input as Record<string, unknown>) : {};
    const file = [args.file_path, args.path].find((v): v is string => typeof v === "string");

    // The hook runner passes Loopmind's own event names; Cursor's native names are accepted too.
    const NATIVE: Record<string, string> = { SessionStart: "sessionStart", SessionEnd: "sessionEnd", UserPromptSubmit: "beforeSubmitPrompt", PostToolUse: "postToolUse", PostToolUseFailure: "postToolUseFailure", Stop: "stop" };
    switch (NATIVE[hook] ?? hook) {
      case "sessionStart":
        return { ...base, eventType: "session_start", payload: {} };
      case "sessionEnd":
        return { ...base, eventType: "session_end", payload: { reason: raw.reason } };
      case "beforeSubmitPrompt":
        return { ...base, eventType: "prompt", payload: { text: typeof raw.prompt === "string" ? raw.prompt : "" } };
      case "PreToolUse": {
        if (!toolName) return null;
        const mapped = toolName === "shell" ? { command: args.command } : file ? { path: file, ...(typeof args.old_string === "string" ? { oldString: args.old_string } : {}), ...(typeof args.new_string === "string" ? { newString: args.new_string } : {}) } : args;
        return { ...base, eventType: "tool_call", toolName, arguments: mapped, payload: file ? { file } : {} };
      }
      case "postToolUse":
      case "postToolUseFailure": {
        if (!toolName) return null;
        const failed = hook === "postToolUseFailure";
        const exitCode = toolName === "shell" ? (failed ? (exitCodeOf(raw.tool_output) ?? 1) : exitCodeOf(raw.tool_output)) : undefined;
        const error = failed || (exitCode !== undefined && exitCode !== 0);
        return { ...base, eventType: "tool_result", toolName, resultStatus: error ? "error" : "success", ...(exitCode !== undefined ? { exitCode } : {}), payload: {} };
      }
      case "stop": {
        const usage = raw.tokenUsage as AgentEvent["tokenUsage"] | undefined;
        return { ...base, eventType: "session_checkpoint", ...(usage ? { tokenUsage: usage } : {}), payload: {} };
      }
      case "loopmind.recall":
        return typeof raw.procedureId === "string" ? { ...base, eventType: "recall", payload: { procedureId: raw.procedureId } } : null;
      default:
        return null;
    }
  }

  async validateInstallation(): Promise<AdapterHealth> {
    const file = await readHooks(process.cwd());
    const present = HOOK_EVENTS.filter((event) => file?.hooks?.[event]?.some((entry) => isOurs(entry.command)));
    const warnings: string[] = [];
    if (present.length === 0) warnings.push("Loopmind hooks are missing from .cursor/hooks.json");
    else if (present.length < HOOK_EVENTS.length) warnings.push(`Only ${present.length} of ${HOOK_EVENTS.length} Loopmind hooks are installed; run \`loopmind install\` again`);
    warnings.push("Note: Cursor reports no token counts, so measured savings are not available there.");
    return { installed: present.length === HOOK_EVENTS.length, compatible: true, warnings };
  }
}

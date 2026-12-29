// Codex provider adapter: records Codex hook events in the common trace format, and connects by writing hooks into the
// project's .codex/hooks.json. Codex asks the user to review and trust new hooks (`/hooks`) before they run.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AdapterCapabilities, AdapterHealth, AgentAdapter } from "@loopmind/adapter-sdk";
import { AGENT_EVENT_SCHEMA_VERSION, CAPTURE_POLICY_VERSION, type AgentEvent } from "@loopmind/event-protocol";

export { codexDialect, runHook } from "./dialect.js";

export const HOOK_EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostModelRequest", "Stop", "SessionEnd"] as const;
export const HOOK_MARKER = "LOOPMIND_HOOK=1";

const TOOL_NAMES: Record<string, string> = { Bash: "shell", apply_patch: "patch" };

interface HooksFile {
  hooks?: Record<string, Array<{ matcher?: string; hooks: Array<{ type: string; command: string; timeout?: number }> }>>;
  [key: string]: unknown;
}

const hooksPath = (root: string) => join(root, ".codex", "hooks.json");
const isOurs = (command: string) => command.includes(HOOK_MARKER);
const exists = (path: string) => stat(path).then(() => true, () => false);

async function readHooks(root: string): Promise<HooksFile | null> {
  try {
    return JSON.parse(await readFile(hooksPath(root), "utf8")) as HooksFile;
  } catch {
    return null;
  }
}

/** The files an `apply_patch` call changes, from the `*** Update File: path` style headers of its patch text. */
export function patchedFiles(patch: string): string[] {
  return [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map((m) => m[1]!.trim());
}

/** The exit code in a shell tool's response, when the response says. Codex does not document its shape, so this is lenient. */
export function exitCodeOf(response: unknown): number | undefined {
  if (typeof response === "string") {
    const match = /exit(?:ed with)?(?: code)?[:=\s]+(-?\d+)/i.exec(response);
    return match ? Number(match[1]) : undefined;
  }
  if (typeof response !== "object" || response === null) return undefined;
  const r = response as Record<string, unknown>;
  for (const key of ["exit_code", "exitCode", "code"]) if (typeof r[key] === "number") return r[key] as number;
  const meta = r.metadata;
  if (typeof meta === "object" && meta !== null) return exitCodeOf(meta);
  for (const key of ["output", "stdout", "text"]) if (typeof r[key] === "string") return exitCodeOf(r[key]);
  return undefined;
}

export interface CodexOptions {
  /** The command that runs the hook entry point; the agent and event name are appended. */
  hookCommand?: string;
}

export class CodexAdapter implements AgentAdapter {
  readonly id = "codex";
  private readonly hookCommand: string;

  constructor(options: CodexOptions = {}) {
    this.hookCommand = options.hookCommand ?? "loopmind-hook";
  }

  async detect(): Promise<boolean> {
    return exists(join(process.cwd(), ".codex"));
  }

  async install(): Promise<void> {
    const root = process.cwd();
    const file = (await readHooks(root)) ?? {};
    const hooks = file.hooks ?? {};
    for (const event of HOOK_EVENTS) {
      const entries = (hooks[event] ?? []).filter((entry) => !entry.hooks.some((h) => isOurs(h.command)));
      entries.push({ hooks: [{ type: "command", command: `${HOOK_MARKER} ${this.hookCommand} codex ${event}`, timeout: 30 }] });
      hooks[event] = entries;
    }
    file.hooks = hooks;
    await mkdir(join(root, ".codex"), { recursive: true });
    await writeFile(hooksPath(root), JSON.stringify(file, null, 2) + "\n");
  }

  async uninstall(): Promise<void> {
    const root = process.cwd();
    const file = await readHooks(root);
    if (!file?.hooks) return;
    for (const event of Object.keys(file.hooks)) {
      const kept = file.hooks[event]!.filter((entry) => !entry.hooks.some((h) => isOurs(h.command)));
      if (kept.length > 0) file.hooks[event] = kept;
      else delete file.hooks[event];
    }
    if (Object.keys(file.hooks).length === 0) delete file.hooks;
    await writeFile(hooksPath(root), JSON.stringify(file, null, 2) + "\n");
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
      provider: "codex" as const,
      sessionId,
      repoRoot,
      projectId: "",
      timestamp: new Date().toISOString(),
      capturePolicyVersion: CAPTURE_POLICY_VERSION,
    };

    const tool = typeof raw.tool_name === "string" ? raw.tool_name : undefined;
    const toolName = tool ? (TOOL_NAMES[tool] ?? tool.toLowerCase()) : undefined;
    const input_ = typeof raw.tool_input === "object" && raw.tool_input !== null ? (raw.tool_input as Record<string, unknown>) : {};

    switch (hook) {
      case "SessionStart":
        return { ...base, eventType: "session_start", payload: { source: raw.source } };
      case "SessionEnd":
        return { ...base, eventType: "session_end", payload: { reason: raw.reason } };
      case "UserPromptSubmit":
        return { ...base, eventType: "prompt", payload: { text: typeof raw.prompt === "string" ? raw.prompt : "" } };
      case "PreToolUse": {
        if (!tool || !toolName) return null;
        const command = typeof input_.command === "string" ? input_.command : undefined;
        if (tool === "apply_patch") {
          const [file] = command ? patchedFiles(command) : [];
          return { ...base, eventType: "tool_call", toolName, arguments: file ? { path: file } : {}, payload: file ? { file } : {} };
        }
        return { ...base, eventType: "tool_call", toolName, arguments: tool === "Bash" ? { command } : input_, payload: {} };
      }
      case "PostToolUse": {
        if (!toolName) return null;
        // A shell call that exited non-zero still fires PostToolUse, so success cannot be assumed: unknown stays unknown.
        const exitCode = toolName === "shell" ? exitCodeOf(raw.tool_response) : undefined;
        const failed = exitCode !== undefined && exitCode !== 0;
        return { ...base, eventType: "tool_result", toolName, resultStatus: failed ? "error" : "success", ...(exitCode !== undefined ? { exitCode } : {}), payload: {} };
      }
      case "Stop": {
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
    const present = HOOK_EVENTS.filter((event) => file?.hooks?.[event]?.some((entry) => entry.hooks.some((h) => isOurs(h.command))));
    const warnings: string[] = [];
    if (present.length === 0) warnings.push("Loopmind hooks are missing from .codex/hooks.json");
    else if (present.length < HOOK_EVENTS.length) warnings.push(`Only ${present.length} of ${HOOK_EVENTS.length} Loopmind hooks are installed; run \`loopmind install\` again`);
    else warnings.push("Note: Codex runs a new hook only after you review and trust it: open /hooks in Codex.");
    return { installed: present.length === HOOK_EVENTS.length, compatible: true, warnings };
  }
}

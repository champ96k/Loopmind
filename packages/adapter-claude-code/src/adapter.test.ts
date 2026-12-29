import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashIntent, type Procedure } from "@loopmind/core";
import { ProcedureStore } from "@loopmind/procedure-store";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { readTrace } from "@loopmind/trace-store";
import { ClaudeCodeAdapter, HOOK_EVENTS, runHook, sessionUsage } from "./index.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "claude-adapter-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const adapter = () => new ClaudeCodeAdapter({ hookCommand: "node /x/hook.js" });
const norm = (raw: Record<string, unknown>) => adapter().normalizeEvent({ session_id: "s1", directory: dir, ...raw });

describe("normalizeEvent", () => {
  it("maps Claude Code tools to the names the rest of Loopmind understands", () => {
    const call = norm({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm test" } });
    expect(call).toMatchObject({ provider: "claude", eventType: "tool_call", toolName: "shell", arguments: { command: "npm test" } });
    const edit = norm({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: join(dir, "a.js"), old_string: "x", new_string: "y" } });
    expect(edit).toMatchObject({ toolName: "edit", arguments: { path: join(dir, "a.js"), oldString: "x", newString: "y" }, payload: { file: join(dir, "a.js") } });
  });

  it("reports a shell call that succeeded as exit 0 and a failed one as an error", () => {
    expect(norm({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: {}, tool_response: {} })).toMatchObject({ eventType: "tool_result", resultStatus: "success", exitCode: 0 });
    expect(norm({ hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: {} })).toMatchObject({ resultStatus: "error", exitCode: 1 });
    expect(norm({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: {}, tool_response: {} })).not.toHaveProperty("exitCode");
  });

  it("captures the prompt, session boundaries and token usage; ignores what it does not know", () => {
    expect(norm({ hook_event_name: "UserPromptSubmit", prompt: "fix the bug" })).toMatchObject({ eventType: "prompt", payload: { text: "fix the bug" } });
    expect(norm({ hook_event_name: "SessionStart" })?.eventType).toBe("session_start");
    expect(norm({ hook_event_name: "Stop", tokenUsage: { input: 1, output: 2, reasoning: 0, cacheRead: 3, cacheWrite: 4 } })).toMatchObject({ eventType: "session_checkpoint", tokenUsage: { cacheRead: 3 } });
    expect(norm({ hook_event_name: "Notification" })).toBeNull();
    expect(adapter().normalizeEvent({ hook_event_name: "PreToolUse" })).toBeNull();
    expect(adapter().normalizeEvent("nope")).toBeNull();
  });
});

describe("install and uninstall", () => {
  it("adds one Loopmind hook per event, keeps the user's own hooks, and removes only its own", async () => {
    mkdirSync(join(dir, ".claude"));
    const mine = { type: "command", command: "echo mine" };
    writeFileSync(join(dir, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { Stop: [{ hooks: [mine] }] } }));

    expect(await adapter().detect()).toBe(true);
    await adapter().install();
    await adapter().install(); // idempotent
    const installed = JSON.parse(readFileSync(join(dir, ".claude", "settings.local.json"), "utf8"));
    expect(installed.permissions.allow).toEqual(["Bash(ls)"]);
    expect(installed.hooks.Stop).toHaveLength(2);
    expect(installed.hooks.PreToolUse).toHaveLength(1);
    expect(installed.hooks.PreToolUse[0].matcher).toBe("*");
    expect(installed.hooks.PreToolUse[0].hooks[0].command).toBe("LOOPMIND_HOOK=1 node /x/hook.js claude PreToolUse");
    expect(Object.keys(installed.hooks).sort()).toEqual([...HOOK_EVENTS].sort());
    expect(await adapter().validateInstallation()).toMatchObject({ installed: true, warnings: [] });

    await adapter().uninstall();
    const after = JSON.parse(readFileSync(join(dir, ".claude", "settings.local.json"), "utf8"));
    expect(after.hooks).toEqual({ Stop: [{ hooks: [mine] }] });
    expect((await adapter().validateInstallation()).installed).toBe(false);
  });

  it("detects a project by its .claude folder or CLAUDE.md, and nothing else", async () => {
    expect(await adapter().detect()).toBe(false);
    writeFileSync(join(dir, "CLAUDE.md"), "# x");
    expect(await adapter().detect()).toBe(true);
  });
});

describe("sessionUsage", () => {
  it("counts each message once, however many times the transcript repeated it", async () => {
    const line = (id: string, usage: object) => JSON.stringify({ type: "assistant", message: { id, usage } });
    const file = join(dir, "t.jsonl");
    writeFileSync(file, [
      line("m1", { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 }),
      line("m1", { input_tokens: 5, output_tokens: 9, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 }),
      line("m2", { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 }),
      JSON.stringify({ type: "user", message: { content: "hi" } }),
      "{ partial",
    ].join("\n"));
    expect(await sessionUsage(file)).toEqual({ input: 7, output: 12, reasoning: 0, cacheRead: 300, cacheWrite: 10 });
    expect(await sessionUsage(join(dir, "missing.jsonl"))).toBeUndefined();
  });
});

describe("a Claude Code session, end to end", () => {
  const hook = (event: string, payload: Record<string, unknown>) => runHook(event, JSON.stringify({ session_id: "s1", cwd: dir, ...payload }), { CLAUDE_PROJECT_DIR: dir });
  const tool = async (name: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    await hook("PreToolUse", { tool_name: name, tool_input: input });
    return hook("PostToolUse", { tool_name: name, tool_input: input, tool_response: {}, ...extra });
  };
  const transcript = (n: number) => {
    const file = join(dir, "transcript.jsonl");
    writeFileSync(file, Array.from({ length: n }, (_, i) => JSON.stringify({ type: "assistant", message: { id: `m${i}`, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100 } } })).join("\n"));
    return file;
  };

  async function task(prompt: string, file: string): Promise<void> {
    await hook("SessionStart", {});
    await hook("UserPromptSubmit", { prompt });
    await tool("Read", { file_path: file });
    await tool("Grep", { pattern: "FIELDS" });
    await tool("Edit", { file_path: file, old_string: "['title']", new_string: "['title', 'x']" });
    await tool("Bash", { command: "node verify.js" });
    await hook("Stop", { transcript_path: transcript(3) });
  }

  it("records a task the way OpenCode does, so it becomes a verified run and a memory", async () => {
    const file = join(dir, "model.js");
    writeFileSync(file, "export const FIELDS = ['title', 'x'];\n");
    await task("fix the update that drops the priority field", file);

    const { events } = await readTrace(join(dir, ".loopmind", "traces", "current.jsonl"));
    expect(events.map((e) => e.eventType)).toEqual(["session_start", "prompt", "tool_call", "tool_result", "tool_call", "tool_result", "tool_call", "tool_result", "tool_call", "tool_result", "session_checkpoint"]);
    expect(events.every((e) => e.provider === "claude")).toBe(true);

    const store = await ProcedureStore.open(join(dir, ".loopmind", "procedures.db"));
    const result = await syncTraceIntoStore(store, join(dir, ".loopmind", "traces", "current.jsonl"), { projectId: dir, repoRoot: dir });
    expect(result).toMatchObject({ episodeCount: 1, verifiedCount: 1, promotedCount: 1 });
    const [run] = store.listRuns(dir, dir);
    expect(run).toMatchObject({ toolCallCount: 4, verificationStatus: "verified", tokenUsage: { input: 30, cacheRead: 3000, cacheWrite: 300 } });
    expect(store.list()[0]?.changes).toEqual([{ file, from: "['title']", to: "['title', 'x']" }]);
    store.close();
  });

  it("hands the agent a remembered fix on its third call, but not once it has started editing", async () => {
    const file = join(dir, "model.js");
    writeFileSync(file, "export const FIELDS = ['title', 'x'];\n");
    const now = new Date().toISOString();
    const memory: Procedure = {
      id: "m1", intent: "fix the update that drops the priority field", intentHash: hashIntent("fix the update that drops the priority field"),
      scope: { projectId: dir, repoRoot: dir }, parameters: [], steps: ["Run `node verify.js`."], filesTouched: [file],
      changes: [{ file, from: "['title']", to: "['title', 'x']" }], dependenciesTouched: [],
      verification: { command: "node verify.js", exitCode: 0, relevanceChecked: true }, preconditions: [], sourceTraceRefs: [],
      trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
      lifecycleState: "verified", version: 1, createdAt: now, updatedAt: now,
    };
    const store = await ProcedureStore.open(join(dir, ".loopmind", "procedures.db"));
    store.insert(memory);
    // The memory's own task cost enough calls to be worth recalling.
    store.insertRun({ id: "src", scope: { projectId: dir, repoRoot: dir }, sessionId: "old", intent: memory.intent, verificationStatus: "verified", toolCallCount: 12, eventCount: 30, promotedProcedureId: "m1", sourceTraceRef: { traceFilePath: "", eventIds: [] }, createdAt: now });
    store.close();

    expect(await hook("UserPromptSubmit", { prompt: "fix the update that drops the priority field again" })).toBe("");
    expect(await tool("Read", { file_path: file })).toBe("");
    expect(await tool("Grep", { pattern: "FIELDS" })).toBe("");
    const third = JSON.parse(await tool("Glob", { pattern: "**/*.js" }));
    expect(third.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(third.hookSpecificOutput.additionalContext).toContain("Loopmind");
    expect(third.hookSpecificOutput.additionalContext).toContain("['title']");
    expect(await tool("Read", { file_path: file })).toBe(""); // only once

    const { events } = await readTrace(join(dir, ".loopmind", "traces", "current.jsonl"));
    expect(events.filter((e) => e.eventType === "recall")).toHaveLength(1);

    // A fresh session that edits straight away never gets the note.
    await hook("UserPromptSubmit", { session_id: "s2", prompt: "fix the update that drops the priority field once more" });
    expect(await tool("Edit", { file_path: file, old_string: "a", new_string: "b" }, { session_id: "s2" })).toBe("");
    expect(await tool("Read", { file_path: file }, { session_id: "s2" })).toBe("");
  });

  it("never fails the agent, whatever it is sent", async () => {
    expect(await runHook("PreToolUse", "not json", {})).toBe("");
    expect(await runHook("PreToolUse", "{}", { CLAUDE_PROJECT_DIR: join(dir, "does", "not", "exist") })).toBe("");
  });

  it("records nothing while paused", async () => {
    mkdirSync(join(dir, ".loopmind"), { recursive: true });
    writeFileSync(join(dir, ".loopmind", "state.json"), JSON.stringify({ initialized: true, paused: true }));
    await hook("UserPromptSubmit", { prompt: "do a thing" });
    await tool("Bash", { command: "ls" });
    const { events } = await readTrace(join(dir, ".loopmind", "traces", "current.jsonl"));
    expect(events).toEqual([]);
  });
});

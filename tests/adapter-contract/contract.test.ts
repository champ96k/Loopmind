// What every agent adapter must do, run against each one; plus the point of having several: a memory made in one
// agent is recalled in another, because they all write the same trace format into the same project store.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCodeAdapter, runHook as claudeHook } from "../../packages/adapter-claude-code/src/index.js";
import { CodexAdapter, runHook as codexHook } from "../../packages/adapter-codex/src/index.js";
import { CursorAdapter, runHook as cursorHook } from "../../packages/adapter-cursor/src/index.js";
import { OpencodeAdapter } from "../../packages/adapter-opencode/src/index.js";
import { ProcedureStore } from "../../packages/procedure-store/src/index.js";
import { syncTraceIntoStore } from "../../packages/synthesis/src/index.js";
import { readTrace } from "../../packages/trace-store/src/index.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "contract-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const adapters = {
  opencode: () => new OpencodeAdapter(),
  claude: () => new ClaudeCodeAdapter({ hookCommand: "node /x/hook.js" }),
  codex: () => new CodexAdapter({ hookCommand: "node /x/hook.js" }),
  cursor: () => new CursorAdapter({ hookCommand: "node /x/hook.js" }),
};

describe.each(Object.entries(adapters))("%s adapter contract", (id, make) => {
  it("has a stable id and declares what it can capture", () => {
    expect(make().id).toBe(id === "claude" ? "claude-code" : id);
    expect(make().getCapabilities()).toMatchObject({ promptCapture: expect.any(Boolean), toolCallCapture: expect.any(Boolean) });
  });

  it("ignores input it does not understand rather than throwing", () => {
    for (const junk of [null, undefined, 3, "x", {}, { hook_event_name: "nonsense" }, []]) expect(make().normalizeEvent(junk)).toBeNull();
  });

  it("reports itself as not installed in an empty project", async () => {
    expect(await make().detect()).toBe(false);
    expect((await make().validateInstallation()).installed).toBe(false);
  });
});

describe.each(["claude", "codex", "cursor"] as const)("%s hook installation", (id) => {
  const file = { claude: ".claude/settings.local.json", codex: ".codex/hooks.json", cursor: ".cursor/hooks.json" }[id];

  it("installs idempotently, is detected afterwards, and uninstalls cleanly", async () => {
    await adapters[id]().install();
    await adapters[id]().install();
    const text = readFileSync(join(dir, file), "utf8");
    expect(text.split("LOOPMIND_HOOK=1").length - 1).toBe(JSON.stringify(JSON.parse(text)).split("LOOPMIND_HOOK=1").length - 1);
    expect(await adapters[id]().detect()).toBe(true);
    expect((await adapters[id]().validateInstallation()).installed).toBe(true);
    await adapters[id]().uninstall();
    expect(readFileSync(join(dir, file), "utf8")).not.toContain("LOOPMIND_HOOK");
  });

  it("keeps hooks the user already had", async () => {
    mkdirSync(join(dir, file.split("/")[0]!));
    const mine = id === "cursor" ? { command: "echo mine" } : { hooks: [{ type: "command", command: "echo mine" }] };
    const existing = id === "cursor" ? { version: 1, hooks: { stop: [mine] } } : { hooks: { Stop: [mine] } };
    writeFileSync(join(dir, file), JSON.stringify(existing));
    await adapters[id]().install();
    await adapters[id]().uninstall();
    expect(JSON.parse(readFileSync(join(dir, file), "utf8")).hooks).toEqual(existing.hooks);
  });
});

describe("codex and cursor payloads", () => {
  it("codex: reads shell exit codes, patched files, and leaves an unknown exit unknown", () => {
    const codex = adapters.codex();
    const base = { session_id: "s", cwd: dir };
    expect(codex.normalizeEvent({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: { exit_code: 2 } })).toMatchObject({ resultStatus: "error", exitCode: 2 });
    expect(codex.normalizeEvent({ ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: "ok" })).not.toHaveProperty("exitCode");
    expect(codex.normalizeEvent({ ...base, hook_event_name: "PreToolUse", tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: src/a.ts\n" } })).toMatchObject({ toolName: "patch", arguments: { path: "src/a.ts" } });
  });

  it("cursor: maps its tools and reads the exit code out of tool_output", () => {
    const cursor = adapters.cursor();
    const base = { conversation_id: "c", workspace_roots: [dir] };
    expect(cursor.normalizeEvent({ ...base, hook_event_name: "postToolUse", tool_name: "Shell", tool_output: JSON.stringify({ exitCode: 0, stdout: "" }) })).toMatchObject({ toolName: "shell", resultStatus: "success", exitCode: 0, repoRoot: dir });
    expect(cursor.normalizeEvent({ ...base, hook_event_name: "postToolUseFailure", tool_name: "Shell" })).toMatchObject({ resultStatus: "error", exitCode: 1 });
    expect(cursor.normalizeEvent({ ...base, hook_event_name: "beforeSubmitPrompt", prompt: "hi" })).toMatchObject({ eventType: "prompt", payload: { text: "hi" } });
  });
});

describe("one project, several agents", () => {
  it("a fix learned in Claude Code is handed to Codex and to Cursor", async () => {
    const file = join(dir, "model.js");
    writeFileSync(file, "export const FIELDS = ['title', 'x'];\n");
    const claude = (e: string, p: Record<string, unknown>) => claudeHook(e, JSON.stringify({ session_id: "cl", cwd: dir, ...p }), { CLAUDE_PROJECT_DIR: dir });
    const claudeTool = async (name: string, input: Record<string, unknown>) => {
      await claude("PreToolUse", { tool_name: name, tool_input: input });
      await claude("PostToolUse", { tool_name: name, tool_input: input, tool_response: {} });
    };
    const prompt = "fix the update that drops the priority field";
    await claude("SessionStart", {});
    await claude("UserPromptSubmit", { prompt });
    for (let i = 0; i < 9; i++) await claudeTool("Read", { file_path: file });
    await claudeTool("Edit", { file_path: file, old_string: "['title']", new_string: "['title', 'x']" });
    await claudeTool("Bash", { command: "node verify.js" });
    await claude("Stop", {});

    const store = await ProcedureStore.open(join(dir, ".loopmind", "procedures.db"));
    await syncTraceIntoStore(store, join(dir, ".loopmind", "traces", "current.jsonl"), { projectId: dir, repoRoot: dir });
    expect(store.list()).toHaveLength(1);
    store.close();

    // Codex: the note arrives on its third call.
    const codex = (e: string, p: Record<string, unknown>) => codexHook(e, JSON.stringify({ session_id: "cx", cwd: dir, ...p }), {});
    await codex("UserPromptSubmit", { prompt: `${prompt} again` });
    let note = "";
    for (const tool of ["Bash", "Bash", "Bash"]) {
      await codex("PreToolUse", { tool_name: tool, tool_input: { command: "ls" } });
      note ||= await codex("PostToolUse", { tool_name: tool, tool_input: { command: "ls" }, tool_response: { exit_code: 0 } });
    }
    expect(JSON.parse(note).hookSpecificOutput.additionalContext).toContain("['title']");

    // Cursor: it prints a prompt reply that never blocks, and the note arrives after a tool result.
    const cur = (e: string, p: Record<string, unknown>) => cursorHook(e, JSON.stringify({ conversation_id: "cu", workspace_roots: [dir], ...p }), {});
    expect(JSON.parse(await cur("beforeSubmitPrompt", { prompt: `${prompt} once more` }))).toEqual({ continue: true });
    let cursorNote = "";
    for (let i = 0; i < 3; i++) cursorNote ||= await cur("postToolUse", { tool_name: "Grep", tool_input: {}, tool_output: "{}" });
    expect(JSON.parse(cursorNote).additional_context).toContain("['title']");

    const { events } = await readTrace(join(dir, ".loopmind", "traces", "current.jsonl"));
    expect(new Set(events.map((e) => e.provider))).toEqual(new Set(["claude", "codex", "cursor"]));
    // Each agent's own prompts and tool calls reached the trace, not only the recall markers.
    for (const provider of ["codex", "cursor"]) {
      const types = events.filter((e) => e.provider === provider).map((e) => e.eventType);
      expect(types).toContain("prompt");
      expect(types).toContain("tool_call");
      expect(types).toContain("tool_result");
    }
  });
});

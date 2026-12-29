import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashIntent, type Procedure, type Run } from "@loopmind/core";
import { ProcedureStore } from "@loopmind/procedure-store";
import { readTrace } from "@loopmind/trace-store";
import plugin from "./plugin.js";

type Hook = (input: Record<string, unknown>) => Promise<void>;

describe("OpenCode plugin capture", () => {
  let dir: string;
  let hooks: Map<string, Hook>;
  let dispose: () => Promise<void>;
  let context: unknown[];
  let compacted: unknown[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-plugin-test-"));
    hooks = new Map();
    context = [];
    compacted = [];
    const hook = async (name: string, fn: Hook) => {
      hooks.set(name, fn);
      return { dispose: async () => {} };
    };
    const ctx = {
      location: { directory: dir },
      event: { subscribe: async function* () {} },
      session: {
        hook,
        get: async () => ({ tokens: undefined }),
        context: async () => context,
        compact: async (input: unknown) => compacted.push(input),
      },
      tool: { hook },
    };
    dispose = (await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])) as () => Promise<void>;
  });

  afterEach(async () => {
    await dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  const before = (tool: string, input: Record<string, unknown>) =>
    hooks.get("execute.before")!({ sessionID: "s1", tool, id: "c1", input });
  const after = (tool: string, exit?: number) =>
    hooks.get("execute.after")!({ sessionID: "s1", tool, id: "c1", status: "completed", result: { metadata: { exit } } });
  const events = async () => (await readTrace(join(dir, ".loopmind/traces/current.jsonl"))).events;

  it("redacts secrets in tool arguments, not only in the payload", async () => {
    await before("shell", { command: "OPENAI_API_KEY=fakefakefake123 node verify.js" });
    const [event] = await events();
    expect(event?.arguments?.command).toBe("OPENAI_API_KEY=[REDACTED] node verify.js");
    expect(JSON.stringify(event)).not.toContain("fakefakefake123");
  });

  it("does not record tool calls on excluded files given as absolute paths", async () => {
    await before("read", { path: join(dir, ".env") });
    await before("read", { path: join(dir, "secrets/prod.json") });
    await before("read", { path: join(dir, "apps/api/.env") });
    await before("read", { path: join(dir, "index.js") });
    expect((await events()).map((e) => e.payload.file)).toEqual([join(dir, "index.js")]);
  });

  it("records nothing while paused and records again after resume", async () => {
    const statePath = join(dir, ".loopmind/state.json");
    mkdirSync(join(dir, ".loopmind"), { recursive: true });
    writeFileSync(statePath, JSON.stringify({ initialized: true, paused: true }));
    await before("shell", { command: "ls" });
    expect(await events()).toHaveLength(0);

    writeFileSync(statePath, JSON.stringify({ initialized: true, paused: false }));
    await before("shell", { command: "ls" });
    expect(await events()).toHaveLength(1);
  });

  it("records a completed shell call with a non-zero exit code as an error", async () => {
    await after("shell", 3);
    await after("shell", 0);
    expect((await events()).map((e) => [e.resultStatus, e.exitCode])).toEqual([
      ["error", 3],
      ["success", 0],
    ]);
  });

  it("does not treat a directory as a touched file", async () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/a.js"), "");
    await before("read", { path: "." });
    await before("read", { path: join(dir, "src") });
    await before("read", { path: "src/a.js" });
    expect((await events()).map((e) => e.payload.file)).toEqual([undefined, undefined, "src/a.js"]);
  });

  describe("memory injection", () => {
    const TASK = "fix token refresh dropping the user id";
    let store: ProcedureStore;

    beforeEach(async () => {
      process.env.LOOPMIND_INJECT = "prompt";
      store = await ProcedureStore.open(join(dir, ".loopmind/procedures.db"));
      writeFileSync(join(dir, "auth.ts"), "");
    });
    afterEach(() => {
      delete process.env.LOOPMIND_INJECT;
      store.close();
    });

    const addMemory = (id: string, intent: string, overrides: Partial<Procedure> = {}) =>
      store.insert({
        id,
        intent,
        intentHash: hashIntent(intent),
        scope: { projectId: dir, repoRoot: dir },
        parameters: [],
        steps: ["Run `pnpm test`."],
        filesTouched: [join(dir, "auth.ts")],
        dependenciesTouched: [],
        verification: { command: "pnpm test", exitCode: 0, relevanceChecked: false },
        preconditions: [],
        sourceTraceRefs: [],
        trust: { confidence: 0.4, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
        lifecycleState: "verified",
        version: 1,
        createdAt: "",
        updatedAt: "",
        ...overrides,
      });
    const addRun = (id: string, toolCallCount: number, overrides: Partial<Run> = {}) =>
      store.insertRun({
        id,
        scope: { projectId: dir, repoRoot: dir },
        sessionId: "earlier",
        intent: TASK,
        verificationStatus: "verified",
        toolCallCount,
        eventCount: 0,
        sourceTraceRef: { traceFilePath: "", eventIds: [] },
        createdAt: "",
        ...overrides,
      });
    const prompt = async (text: string, sessionID = "now") => {
      const input = { sessionID, prompt: { text } };
      await hooks.get("prompt")!(input);
      return input.prompt.text;
    };

    it("adds a note naming the changed file and check, once per session", async () => {
      addMemory("m1", TASK);
      addRun("r1", 12, { promotedProcedureId: "m1" });
      const text = await prompt(TASK);
      expect(text).toContain("Edit: auth.ts\nVerify: `pnpm test`");
      expect(text.endsWith(TASK)).toBe(true);
      expect(await prompt(TASK)).toBe(TASK);
      expect(await prompt(TASK, "another")).not.toBe(TASK);
    });

    it("in midrun mode leaves the prompt alone and adds the note to the third call's output, unless an edit came first", async () => {
      process.env.LOOPMIND_INJECT = "midrun";
      try {
        addMemory("m1", TASK);
        addRun("r1", 12, { promotedProcedureId: "m1" });
        expect(await prompt(TASK)).toBe(TASK);
        const call = async (tool: string, sessionID: string) => {
          const input = { sessionID, tool, id: "c", status: "completed", result: { content: "out" } as { content: string } };
          await hooks.get("execute.after")!(input);
          return input.result.content;
        };
        expect(await call("read", "now")).toBe("out");
        expect(await call("grep", "now")).toBe("out");
        expect(await call("read", "now")).toContain("Verify: `pnpm test`");
        expect(await call("read", "now")).toBe("out");

        expect(await prompt(TASK, "other")).toBe(TASK);
        expect(await call("read", "other")).toBe("out");
        expect(await call("edit", "other")).toBe("out");
        expect(await call("read", "other")).toBe("out");
        expect(await call("read", "other")).toBe("out");
      } finally {
        process.env.LOOPMIND_INJECT = "prompt";
      }
    });

    it("in off mode adds nothing", async () => {
      process.env.LOOPMIND_INJECT = "off";
      try {
        addMemory("m1", TASK);
        addRun("r1", 12, { promotedProcedureId: "m1" });
        expect(await prompt(TASK)).toBe(TASK);
      } finally {
        process.env.LOOPMIND_INJECT = "prompt";
      }
    });

    it("adds nothing while paused", async () => {
      addMemory("m1", TASK);
      addRun("r1", 12, { promotedProcedureId: "m1" });
      writeFileSync(join(dir, ".loopmind/state.json"), JSON.stringify({ initialized: true, paused: true }));
      expect(await prompt(TASK)).toBe(TASK);
    });

    it("adds nothing to a one-word prompt, even one that matches a title exactly", async () => {
      addMemory("m1", "continue");
      addRun("r1", 12, { promotedProcedureId: "m1" });
      expect(await prompt("continue")).toBe("continue");
    });

    it("does not repeat a memory made in the same session", async () => {
      addMemory("m1", TASK);
      addRun("r1", 12, { promotedProcedureId: "m1" });
      expect(await prompt(TASK, "earlier")).toBe(TASK);
    });

    it("skips a memory whose original task was already cheap", async () => {
      addMemory("m1", TASK);
      addRun("r1", 4, { promotedProcedureId: "m1" });
      expect(await prompt(TASK)).toBe(TASK);
    });

    it("skips a memory whose changed files are all gone", async () => {
      addMemory("m1", TASK, { filesTouched: ["deleted.ts"] });
      addRun("r1", 12, { promotedProcedureId: "m1" });
      expect(await prompt(TASK)).toBe(TASK);
    });

    it("skips a memory when any one of its changed files is gone", async () => {
      addMemory("m1", TASK, { filesTouched: [join(dir, "auth.ts"), "moved.ts"] });
      addRun("r1", 12, { promotedProcedureId: "m1" });
      expect(await prompt(TASK)).toBe(TASK);
    });

    it("stops using a memory that did not help, but keeps one that did", async () => {
      addMemory("m1", TASK);
      addRun("r1", 12, { promotedProcedureId: "m1" });
      for (const id of ["a", "b", "c"]) addRun(id, 15, { recalledProcedureId: "m1" });
      expect(await prompt(TASK)).toBe(TASK);
      for (const id of ["d", "e", "f"]) addRun(id, 5, { recalledProcedureId: "m1" });
      expect(await prompt(TASK)).not.toBe(TASK);
    });

    it("keeps using a memory after a cheaper run replaced it with a new version", async () => {
      addMemory("m1", TASK, { lifecycleState: "superseded" });
      addRun("r1", 12, { promotedProcedureId: "m1" });
      addMemory("m2", TASK, { version: 2, supersedes: "m1" });
      addRun("r2", 3, { promotedProcedureId: "m2", recalledProcedureId: "m1" });
      expect(await prompt(TASK)).not.toBe(TASK);
    });
  });

  it("compacts a large conversation when the next prompt arrives, unless paused", async () => {
    const assistant = (read: number) => ({ type: "assistant", tokens: { input: 0, cache: { read, write: 0 } } });
    const prompt = () => hooks.get("prompt")!({ sessionID: "s1", prompt: { text: "next task" } });

    context = [assistant(7_000), assistant(20_000)];
    await prompt();
    expect(compacted).toEqual([]);

    context = [assistant(7_000), assistant(90_000)];
    await prompt();
    expect(compacted).toEqual([{ sessionID: "s1" }]);

    writeFileSync(join(dir, ".loopmind/state.json"), JSON.stringify({ initialized: true, paused: true }));
    await prompt();
    expect(compacted).toHaveLength(1);
  });

  it("answers a repeated overview question from the saved report until the code changes", async () => {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
    git("init", "-q");
    git("commit", "-qm", "init", "--allow-empty");
    const prompt = async (sessionID: string) => {
      const input = { sessionID, prompt: { text: "check progress" } };
      await hooks.get("prompt")!(input);
      return input.prompt.text;
    };

    expect(await prompt("a")).toBe("check progress");
    const tool = { type: "tool" };
    const report = `The project is half done. ${"detail ".repeat(60)}`.trim();
    context = [{ type: "user" }, { type: "assistant", content: [tool, tool, tool, { type: "text", text: report }] }];
    await hooks.get("experimental.idle")!({ sessionID: "a" });
    context = [];

    expect(await prompt("b")).toContain(report);
    expect(await prompt("b")).toBe("check progress");
    writeFileSync(join(dir, "new.ts"), "x");
    expect(await prompt("c")).toBe("check progress");
  });
});

describe("mid-run injection helpers", () => {
  it("appends the note to string, array and output results", async () => {
    const { withNote, injectionMode } = await import("./midrun.js");
    expect(withNote({ content: "out" }, "N").content).toBe("out\n\nN");
    expect(withNote({ content: [{ type: "text", text: "a" }] }, "N").content).toEqual([
      { type: "text", text: "a" },
      { type: "text", text: "N" },
    ]);
    expect(withNote({ output: "o" }, "N").output).toBe("o\n\nN");
    expect(withNote<{ content?: unknown }>({}, "N").content).toBe("N");
    expect(injectionMode({ LOOPMIND_INJECT: "prompt" })).toBe("prompt");
    expect(injectionMode({ LOOPMIND_INJECT: "off" })).toBe("off");
    expect(injectionMode({})).toBe("midrun");
  });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import plugin, { guarded } from "./plugin.js";

type Hook = (input: never) => Promise<void> | void;

async function start(dir: string): Promise<{ hooks: Map<string, Hook>; stop: () => Promise<void> }> {
  const hooks = new Map<string, Hook>();
  const hook = async (name: string, fn: Hook) => {
    hooks.set(name, fn);
    return { dispose: async () => {} };
  };
  const ctx = {
    location: { directory: dir },
    event: { subscribe: async function* () {} },
    session: { hook, get: async () => ({ tokens: undefined }), context: async () => [], compact: async () => {} },
    tool: { hook },
  };
  const stop = (await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])) as () => Promise<void>;
  return { hooks, stop };
}

describe("the agent works normally when Loopmind is broken or stopped", () => {
  const dirs: string[] = [];
  const project = () => {
    const dir = mkdtempSync(join(tmpdir(), "loopmind-resilience-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("guarded() turns a throwing handler into a no-op", async () => {
    await expect(guarded(async () => { throw new Error("disk full"); })(undefined)).resolves.toBeUndefined();
  });

  it("starts with a corrupt memory database and leaves prompts and tool calls untouched", async () => {
    const dir = project();
    mkdirSync(join(dir, ".loopmind"), { recursive: true });
    writeFileSync(join(dir, ".loopmind", "procedures.db"), "this is not a database");
    const { hooks, stop } = await start(dir);

    const prompt = { text: "fix the cache key bug in core.js" };
    await hooks.get("prompt")!({ sessionID: "s1", prompt } as never);
    expect(prompt.text).toBe("fix the cache key bug in core.js");

    const call = { command: "npm test" };
    await hooks.get("execute.before")!({ sessionID: "s1", tool: "shell", id: "c1", input: call } as never);
    await hooks.get("execute.after")!({ sessionID: "s1", tool: "shell", id: "c1", status: "completed", result: { metadata: { exit: 0 } } } as never);
    await stop();
  });

  it("does not throw when the trace location cannot be written", async () => {
    const dir = project();
    // `.loopmind/traces` is a file, so every append fails.
    mkdirSync(join(dir, ".loopmind"), { recursive: true });
    writeFileSync(join(dir, ".loopmind", "traces"), "in the way");
    const { hooks, stop } = await start(dir);
    const prompt = { text: "do the task" };
    await expect(hooks.get("prompt")!({ sessionID: "s1", prompt } as never)).resolves.toBeUndefined();
    await expect(hooks.get("execute.before")!({ sessionID: "s1", tool: "shell", id: "c1", input: { command: "ls | wc -l" } } as never)).resolves.toBeUndefined();
    await stop();
  });

  it("changes nothing about a command while paused", async () => {
    const dir = project();
    mkdirSync(join(dir, ".loopmind"), { recursive: true });
    writeFileSync(join(dir, ".loopmind", "state.json"), JSON.stringify({ initialized: true, paused: true }));
    const { hooks, stop } = await start(dir);
    const input = { command: "npm test | tail -5" };
    await hooks.get("execute.before")!({ sessionID: "s1", tool: "shell", id: "c1", input } as never);
    expect(input).toEqual({ command: "npm test | tail -5" });
    await stop();
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTrace } from "@loopmind/trace-store";
import plugin from "./plugin.js";

type Hook = (input: Record<string, unknown>) => Promise<void>;

describe("OpenCode plugin capture", () => {
  let dir: string;
  let hooks: Map<string, Hook>;
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-plugin-test-"));
    hooks = new Map();
    const hook = async (name: string, fn: Hook) => {
      hooks.set(name, fn);
      return { dispose: async () => {} };
    };
    const ctx = {
      location: { directory: dir },
      event: { subscribe: async function* () {} },
      session: { hook, get: async () => undefined },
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
});

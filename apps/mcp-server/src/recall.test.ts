import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Procedure } from "@loopmind/core";
import { hashIntent, renderProcedureNote, sameLayoutDirs } from "@loopmind/core";
import { ProcedureStore } from "@loopmind/procedure-store";
import { recallProcedure } from "./recall.js";

function makeProcedure(overrides: Partial<Procedure> = {}): Procedure {
  const now = new Date().toISOString();
  const intent = overrides.intent ?? "Fix the auth token refresh bug";
  return {
    id: "p1",
    intent,
    intentHash: hashIntent(intent),
    scope: { projectId: "proj", repoRoot: "/x" },
    parameters: [],
    steps: ["step1"],
    filesTouched: [],
    dependenciesTouched: [],
    verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true },
    preconditions: [],
    sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("recallProcedure", () => {
  it("finds an exact intent-hash match", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure());
    const found = recallProcedure(store, { query: "Fix the auth token refresh bug", projectId: "proj", repoRoot: "/x" });
    expect(found?.id).toBe("p1");
    store.close();
  });

  it("falls back to lexical overlap scoped to project and repo", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure());
    const found = recallProcedure(store, { query: "auth token refresh is broken", projectId: "proj", repoRoot: "/x" });
    expect(found?.id).toBe("p1");
    store.close();
  });

  it("returns undefined rather than a weak match", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure());
    const found = recallProcedure(store, { query: "completely unrelated database migration", projectId: "proj", repoRoot: "/x" });
    expect(found).toBeUndefined();
    store.close();
  });

  it("does not return a match from a different project", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure());
    const found = recallProcedure(store, { query: "auth token refresh is broken", projectId: "other", repoRoot: "/y" });
    expect(found).toBeUndefined();
    store.close();
  });

  it("excludes superseded and rejected procedures", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure({ lifecycleState: "superseded" }));
    const found = recallProcedure(store, { query: "Fix the auth token refresh bug", projectId: "proj", repoRoot: "/x" });
    expect(found).toBeUndefined();
    store.close();
  });

  const best = async (query: string, intents: string[], skip?: (p: Procedure) => boolean) => {
    const store = await ProcedureStore.open(":memory:");
    for (const intent of intents) store.insert(makeProcedure({ id: intent, intent }));
    const found = recallProcedure(store, { query, projectId: "proj", repoRoot: "/x", ...(skip ? { skip } : {}) });
    store.close();
    return found?.id;
  };

  it("does not match on common words alone", async () => {
    expect(await best("add the logo to the page", ["add the retry logic to the network client"])).toBeUndefined();
    expect(await best("fix the tests", ["fix the login screen"])).toBeUndefined();
  });

  it("matches different forms of the same words", async () => {
    expect(await best("tokens dropped while refreshing", ["Token refresh drops the user"])).toBe("Token refresh drops the user");
  });

  it("falls back to the next best match when the best is skipped", async () => {
    const intents = ["fix login token refresh", "fix login token expiry"];
    expect(await best("fix login token refresh", intents)).toBe(intents[0]);
    expect(await best("fix login token refresh", intents, (p) => p.id === intents[0])).toBe(intents[1]);
  });
});

describe("renderProcedureNote", () => {
  it("orders the recipe search, read, edit, run, verify with paths relative to the repo", () => {
    const note = renderProcedureNote(
      makeProcedure({
        steps: ["Run `cd /x && grep -rn a /x/src`.", "Run `pnpm build`.", "Run `pnpm test`."],
        filesTouched: ["/x/src/auth.ts"],
        filesRead: ["/x/src/model.ts", "/x/src/auth.ts"],
        changes: [{ file: "/x/src/auth.ts", from: "['a']", to: "['a', 'b']" }],
      }),
    );
    expect(note).toContain(
      "Search: `grep -rn a src`\nFix pattern: src/auth.ts `['a']` -> `['a', 'b']`\nEdit: src/auth.ts\nRun: `pnpm build`\nVerify: `pnpm test`\n",
    );
  });

  it("leaves out one-off commands that are too long to be worth carrying", () => {
    const note = renderProcedureNote(makeProcedure({ steps: [`Run \`rg -n a src && ${"x ".repeat(100)}\`.`, "Run `pnpm build`."] }));
    expect(note).toContain("Run: `pnpm build`");
    expect(note).not.toContain("x x x");
    expect(note).not.toContain("Search:");
  });

  it("says which sibling directories hold the same file, so the recipe can be applied to them", () => {
    const root = mkdtempSync(join(tmpdir(), "layout-"));
    for (const entity of ["task", "note", "event"]) {
      mkdirSync(join(root, "src", entity), { recursive: true });
      writeFileSync(join(root, "src", entity, "model.js"), "");
    }
    mkdirSync(join(root, "src", "shared"), { recursive: true });
    writeFileSync(join(root, "src", "shared", "ids.js"), "");
    expect(sameLayoutDirs(root, "src/task/model.js")).toEqual(["src/event", "src/note"]);
    expect(sameLayoutDirs(root, "src/shared/ids.js")).toEqual([]);
    expect(sameLayoutDirs(root, "README.md")).toEqual([]);
    expect(sameLayoutDirs(join(root, "missing"), "src/task/model.js")).toEqual([]);

    const note = renderProcedureNote(makeProcedure({ scope: { projectId: "p", repoRoot: root }, filesTouched: [join(root, "src/task/model.js")] }));
    expect(note).toContain("src/task/model.js (same file in src/event, src/note");
  });

  it("stays within its size limit without cutting a command or path in half", () => {
    const files = Array.from({ length: 50 }, (_, i) => `/x/src/feature/file${i}.ts`);
    const note = renderProcedureNote(
      makeProcedure({ intent: "word ".repeat(500), filesTouched: files, steps: [`Run \`${"y".repeat(190)}\`.`] }),
    );
    expect(note.length).toBeLessThanOrEqual(480);
    expect(note).toContain("Verify: `pnpm test`");
    const shown = note.match(/Edit: (.*)/)?.[1]?.split(", ") ?? [];
    expect(shown.length).toBeGreaterThan(3);
    expect(shown.every((file) => files.includes(`/x/${file}`))).toBe(true);
    expect(note).not.toContain("yyy");
  });
});

describe("recall by touched file names", () => {
  it("matches a paraphrased task that names a file the stored task edited", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure({ intent: "stop dropping note", filesTouched: ["/x/lib/calculator_local_datasource.dart"] }));
    const found = recallProcedure(store, { query: "calculator local datasource dart drops note", projectId: "proj", repoRoot: "/x" });
    expect(found?.id).toBe("p1");
    store.close();
  });
});

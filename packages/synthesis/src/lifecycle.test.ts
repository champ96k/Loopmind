import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPreconditions, hashIntent, recallProcedure, type Procedure, type Run } from "@loopmind/core";
import type { AgentEvent } from "@loopmind/event-protocol";
import { ProcedureStore } from "@loopmind/procedure-store";
import { refreshLifecycle, staleRecallRate } from "./lifecycle.js";
import { syncTraceIntoStore, updateTrustFromRuns } from "./index.js";

function repo(): { root: string; scope: { projectId: string; repoRoot: string } } {
  const root = mkdtempSync(join(tmpdir(), "lifecycle-"));
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "model.js"), "export const FIELDS = ['title', 'priority'];\n");
  writeFileSync(join(root, "src", "other.js"), "export const x = 1;\n");
  writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { zod: "^3.0.0", left: "^1.0.0" } }));
  return { root, scope: { projectId: root, repoRoot: root } };
}

function memory(root: string, over: Partial<Procedure> = {}): Procedure {
  const now = new Date().toISOString();
  const changes = [{ file: "src/model.js", from: "['title']", to: "['title', 'priority']" }];
  return {
    id: "m1", intent: "fix the task update dropping priority", intentHash: hashIntent("fix the task update dropping priority"),
    scope: { projectId: root, repoRoot: root }, parameters: [], steps: ["Run `pnpm test`."], filesTouched: ["src/model.js"], changes,
    dependenciesTouched: ["zod"], verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true },
    preconditions: buildPreconditions(["src/model.js"], changes, ["zod"], root), sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified", version: 1, createdAt: now, updatedAt: now, ...over,
  };
}

describe("Phase 3 exit criteria", () => {
  it("a relevant refactor suppresses the procedure", async () => {
    const { root, scope } = repo();
    const store = await ProcedureStore.open(":memory:");
    store.insert(memory(root));
    expect(recallProcedure(store, { query: "fix the task update dropping priority", ...scope })?.id).toBe("m1");

    // The edited pattern is gone: the model was rewritten.
    writeFileSync(join(root, "src", "model.js"), "export const SCHEMA = {};\n");
    const changes = refreshLifecycle(store, scope);
    expect(changes).toMatchObject([{ procedureId: "m1", from: "verified", to: "stale" }]);
    expect(changes[0]!.reason).toContain("code pattern is gone");
    expect(recallProcedure(store, { query: "fix the task update dropping priority", ...scope })).toBeUndefined();
    store.close();
  });

  it("an unrelated refactor does not", async () => {
    const { root, scope } = repo();
    const store = await ProcedureStore.open(":memory:");
    store.insert(memory(root));
    writeFileSync(join(root, "src", "other.js"), "export const x = 2; // reworked\n");
    // A dependency this memory does not rely on changes version.
    writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { zod: "^3.0.0", left: "^2.0.0" } }));
    expect(refreshLifecycle(store, scope)).toEqual([]);
    expect(store.getById("m1")?.lifecycleState).toBe("verified");
    store.close();
  });

  it("a change to a dependency the memory relies on suppresses it, and restoring the code revives it", async () => {
    const { root, scope } = repo();
    const store = await ProcedureStore.open(":memory:");
    store.insert(memory(root));
    writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { zod: "^4.0.0", left: "^1.0.0" } }));
    expect(refreshLifecycle(store, scope)[0]).toMatchObject({ to: "stale" });
    writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { zod: "^3.0.0", left: "^1.0.0" } }));
    expect(refreshLifecycle(store, scope)[0]).toMatchObject({ from: "stale", to: "verified" });
    store.close();
  });

  it("a new successful trace creates a replacement version, and old versions remain auditable", async () => {
    const { root, scope } = repo();
    const tracePath = join(root, "trace.jsonl");
    const store = await ProcedureStore.open(":memory:");
    const ev = (n: string, eventType: AgentEvent["eventType"], extra: Partial<AgentEvent> = {}): AgentEvent => ({
      schemaVersion: 1, eventId: n, provider: "opencode", sessionId: "s1", projectId: "", repoRoot: root,
      timestamp: "2026-12-29T10:00:00.000Z", eventType, payload: {}, capturePolicyVersion: 1, ...extra,
    });
    const task = (s: string, newText: string): AgentEvent[] => [
      ev(`${s}1`, "prompt", { sessionId: s, payload: { text: "fix the task update dropping priority" } }),
      ev(`${s}2`, "tool_call", { sessionId: s, toolName: "edit", payload: { file: "src/model.js" }, arguments: { path: "src/model.js", oldString: "['title']", newString: newText } }),
      ev(`${s}3`, "tool_call", { sessionId: s, toolName: "shell", arguments: { command: "pnpm test" } }),
      ev(`${s}4`, "tool_result", { sessionId: s, toolName: "shell", exitCode: 0, resultStatus: "success" }),
    ];
    const write = (events: AgentEvent[]) => writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const first = task("a", "['title', 'priority']");
    write(first);
    await syncTraceIntoStore(store, tracePath, scope);
    const [v1] = store.list();
    expect(v1?.lifecycleState).toBe("verified");

    // The model is rewritten: v1 goes stale. The same task is done again against the new code.
    writeFileSync(join(root, "src", "model.js"), "export const SCHEMA = { title: true };\n");
    refreshLifecycle(store, scope);
    expect(store.getById(v1!.id)?.lifecycleState).toBe("stale");
    write([...first, ...task("b", "{ title: true }")]);
    await syncTraceIntoStore(store, tracePath, scope);

    const live = store.list().filter((p) => p.lifecycleState !== "superseded");
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ version: 2, supersedes: v1!.id });
    expect(store.getById(v1!.id)?.lifecycleState).toBe("superseded");
    // Old versions stay on record, in order, with the reason each state changed.
    expect(store.history(live[0]!.id).map((p) => p.version)).toEqual([1, 2]);
    expect(store.history(v1!.id).map((p) => p.version)).toEqual([1, 2]);
    expect(store.lifecycleLog(v1!.id).map((e) => [e.from, e.to])).toEqual([["verified", "stale"], ["stale", "superseded"]]);
    store.close();
  });

  it("measures the stale recall rate and keeps it at zero when recall checks preconditions", async () => {
    const { root, scope } = repo();
    const store = await ProcedureStore.open(":memory:");
    store.insert(memory(root));
    const run = (id: string, recalled?: string): Run => ({
      id, scope, sessionId: id, intent: "t", verificationStatus: "verified", toolCallCount: 5, eventCount: 1,
      ...(recalled ? { recalledProcedureId: recalled } : {}), sourceTraceRef: { traceFilePath: "", eventIds: [] }, createdAt: new Date().toISOString(),
    });
    expect(staleRecallRate([run("r1", "m1")], store.list(), root)).toEqual({ recalls: 1, stale: 0, rate: 0 });
    writeFileSync(join(root, "src", "model.js"), "gone");
    expect(staleRecallRate([run("r1", "m1"), run("r2")], store.list(), root)).toEqual({ recalls: 1, stale: 1, rate: 1 });
    store.close();
  });
});

describe("trust and attribution", () => {
  it("degrades a memory after repeated failures on the same code, but not for failures elsewhere", async () => {
    const { root, scope } = repo();
    const store = await ProcedureStore.open(":memory:");
    store.insert(memory(root));
    const run = (id: string, over: Partial<Run>): Run => ({
      id, scope, sessionId: id, intent: "t", verificationStatus: "unverified", toolCallCount: 5, eventCount: 1,
      recalledProcedureId: "m1", sourceTraceRef: { traceFilePath: "", eventIds: [] }, createdAt: new Date().toISOString(), ...over,
    });
    // Two failures after editing unrelated files: not this memory's fault.
    store.insertRun(run("f1", { filesTouched: ["src/other.js"] }));
    store.insertRun(run("f2", { filesTouched: ["src/other.js"] }));
    updateTrustFromRuns(store, scope);
    refreshLifecycle(store, scope);
    expect(store.getById("m1")).toMatchObject({ lifecycleState: "verified", trust: { verifiedReuseFailures: 0 } });

    // Two failures on the code the memory covers.
    store.insertRun(run("f3", { filesTouched: ["src/model.js"] }));
    store.insertRun(run("f4", { filesTouched: ["src/model.js"] }));
    updateTrustFromRuns(store, scope);
    refreshLifecycle(store, scope);
    expect(store.getById("m1")).toMatchObject({ lifecycleState: "degraded", trust: { verifiedReuseFailures: 2 } });
    expect(recallProcedure(store, { query: "fix the task update dropping priority", ...scope })).toBeUndefined();
    store.close();
  });

  it("promotes a memory to active after a verified reuse, and honors pins and rejections", async () => {
    const { root, scope } = repo();
    const store = await ProcedureStore.open(":memory:");
    store.insert(memory(root, { trust: { confidence: 0.6, verifiedReuseSuccesses: 1, verifiedReuseFailures: 0, manualPin: false, manualRejection: false } }));
    refreshLifecycle(store, scope);
    expect(store.getById("m1")?.lifecycleState).toBe("active");

    store.setTrust("m1", { ...store.getById("m1")!.trust, manualPin: true });
    writeFileSync(join(root, "src", "model.js"), "gone");
    refreshLifecycle(store, scope);
    expect(store.getById("m1")?.lifecycleState).toBe("active"); // pinned: stays despite changed code

    store.setTrust("m1", { ...store.getById("m1")!.trust, manualRejection: true });
    refreshLifecycle(store, scope);
    expect(store.getById("m1")?.lifecycleState).toBe("rejected");
    store.close();
  });
});

import { describe, expect, it } from "vitest";
import type { Procedure, Run } from "@loopmind/core";
import { ProcedureStore } from "./index.js";

function makeProcedure(overrides: Partial<Procedure> = {}): Procedure {
  const now = new Date().toISOString();
  return {
    id: "p1",
    intent: "test intent",
    intentHash: "hash1",
    scope: { projectId: "proj", repoRoot: "/r" },
    parameters: [],
    steps: ["step1"],
    filesTouched: [],
    dependenciesTouched: [],
    verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true },
    preconditions: [],
    sourceTraceRefs: [],
    trust: { confidence: 0.5, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("ProcedureStore", () => {
  it("round-trips a procedure through insert and getById", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure());
    const found = store.getById("p1");
    expect(found?.intent).toBe("test intent");
    expect(found?.steps).toEqual(["step1"]);
    store.close();
  });

  it("finds procedures by exact intent hash", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure({ id: "p1", intentHash: "hash1" }));
    store.insert(makeProcedure({ id: "p2", intentHash: "hash2" }));
    const found = store.findByIntentHash("hash1");
    expect(found.map((p) => p.id)).toEqual(["p1"]);
    store.close();
  });

  it("lists procedures scoped to a project and repo", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure({ id: "p1", scope: { projectId: "a", repoRoot: "/a" } }));
    store.insert(makeProcedure({ id: "p2", scope: { projectId: "b", repoRoot: "/b" } }));
    const found = store.listByProject("a", "/a");
    expect(found.map((p) => p.id)).toEqual(["p1"]);
    store.close();
  });

  it("supersede marks the previous version superseded and inserts the next atomically", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insert(makeProcedure({ id: "p1", version: 1 }));
    store.supersede("p1", makeProcedure({ id: "p2", version: 2, supersedes: "p1" }));

    expect(store.getById("p1")?.lifecycleState).toBe("superseded");
    expect(store.getById("p2")?.lifecycleState).toBe("verified");
    expect(store.list()).toHaveLength(2);
    store.close();
  });

  it("persists across reopen when backed by a file", async () => {
    const path = `/tmp/loopmind-procedure-store-test-${Date.now()}.db`;
    const store1 = await ProcedureStore.open(path);
    store1.insert(makeProcedure());
    store1.close();

    const store2 = await ProcedureStore.open(path);
    expect(store2.getById("p1")?.intent).toBe("test intent");
    store2.close();
  });
});

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "r1",
    scope: { projectId: "proj", repoRoot: "/r" },
    sessionId: "ses_1",
    intent: "fix the bug",
    verificationStatus: "verified",
    toolCallCount: 3,
    eventCount: 7,
    sourceTraceRef: { traceFilePath: "/trace.jsonl", eventIds: ["e1", "e2"] },
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("ProcedureStore runs", () => {
  it("round-trips a run through insertRun and getRunById", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insertRun(makeRun());
    const found = store.getRunById("r1");
    expect(found?.intent).toBe("fix the bug");
    expect(found?.toolCallCount).toBe(3);
    expect(found?.tokenUsage).toBeUndefined();
    store.close();
  });

  it("round-trips optional fields: tokenUsage and promotedProcedureId", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insertRun(
      makeRun({
        tokenUsage: { input: 100, output: 20, reasoning: 5, cacheRead: 50, cacheWrite: 0 },
        promotedProcedureId: "p1",
        recalledProcedureId: "p0",
      }),
    );
    const found = store.getRunById("r1");
    expect(found?.tokenUsage).toEqual({ input: 100, output: 20, reasoning: 5, cacheRead: 50, cacheWrite: 0 });
    expect(found?.promotedProcedureId).toBe("p1");
    expect(found?.recalledProcedureId).toBe("p0");
    store.close();
  });

  it("lists runs scoped to a project and repo, newest first", async () => {
    const store = await ProcedureStore.open(":memory:");
    store.insertRun(makeRun({ id: "r1", scope: { projectId: "a", repoRoot: "/a" }, createdAt: "2026-01-01T00:00:00.000Z" }));
    store.insertRun(makeRun({ id: "r2", scope: { projectId: "a", repoRoot: "/a" }, createdAt: "2026-01-02T00:00:00.000Z" }));
    store.insertRun(makeRun({ id: "r3", scope: { projectId: "b", repoRoot: "/b" } }));

    const found = store.listRuns("a", "/a");
    expect(found.map((r) => r.id)).toEqual(["r2", "r1"]);
    store.close();
  });
});

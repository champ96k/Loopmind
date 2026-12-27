import { describe, expect, it } from "vitest";
import type { Procedure } from "@loopmind/core";
import { hashIntent } from "@loopmind/core";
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
});

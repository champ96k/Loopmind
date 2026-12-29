import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@loopmind/event-protocol";
import { ProcedureStore } from "@loopmind/procedure-store";
import type { Procedure, Run } from "@loopmind/core";
import { syncTraceIntoStore, updateTrustFromRuns } from "./index.js";

function event(overrides: Partial<AgentEvent> & Pick<AgentEvent, "eventId" | "sessionId" | "eventType">): AgentEvent {
  return {
    schemaVersion: 1,
    provider: "opencode",
    projectId: "",
    repoRoot: "/x",
    timestamp: "2026-12-27T00:00:00.000Z",
    payload: {},
    capturePolicyVersion: 1,
    ...overrides,
  };
}

const SCOPE = { projectId: "/x", repoRoot: "/x" };

describe("syncTraceIntoStore", () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("returns all-zero counts for a trace file that does not exist", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    const result = await syncTraceIntoStore(store, join(dir, "missing.jsonl"), SCOPE);
    expect(result.episodeCount).toBe(0);
    store.close();
  });

  it("records one run per episode on first sync", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const events: AgentEvent[] = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "do something" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", toolName: "bash" }),
    ];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    const result = await syncTraceIntoStore(store, tracePath, SCOPE);

    expect(result.episodeCount).toBe(1);
    expect(result.skippedCount).toBe(0);
    const runs = store.listRuns(SCOPE.projectId, SCOPE.repoRoot);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.intent).toBe("do something");
    store.close();
  });

  it("does not duplicate a run when synced twice against the same trace", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const events: AgentEvent[] = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "do something" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", toolName: "bash" }),
    ];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    await syncTraceIntoStore(store, tracePath, SCOPE);
    const second = await syncTraceIntoStore(store, tracePath, SCOPE);

    expect(second.skippedCount).toBe(1);
    expect(store.listRuns(SCOPE.projectId, SCOPE.repoRoot)).toHaveLength(1);
    store.close();
  });

  it("records a new run when the trace grows with a genuinely new episode", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const firstEvents: AgentEvent[] = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "first task" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", toolName: "bash" }),
    ];
    writeFileSync(tracePath, firstEvents.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    await syncTraceIntoStore(store, tracePath, SCOPE);

    const secondEvents: AgentEvent[] = [
      ...firstEvents,
      event({ eventId: "e4", sessionId: "s2", eventType: "session_start" }),
      event({ eventId: "e5", sessionId: "s2", eventType: "prompt", payload: { text: "second task" } }),
      event({ eventId: "e6", sessionId: "s2", eventType: "tool_call", toolName: "bash" }),
    ];
    writeFileSync(tracePath, secondEvents.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const result = await syncTraceIntoStore(store, tracePath, SCOPE);
    expect(result.skippedCount).toBe(1);
    const runs = store.listRuns(SCOPE.projectId, SCOPE.repoRoot);
    expect(runs).toHaveLength(2);
    expect(runs.map((r) => r.intent).sort()).toEqual(["first task", "second task"]);
    store.close();
  });

  it("replaces a stale run rather than duplicating it when a growing trace's segmentation boundary shifts between syncs", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");

    // First sync: only events up through a tool_call on fileA have arrived.
    // mergeFollowUps hasn't yet seen anything to decide whether a later
    // prompt is a follow-up, so this reads as one episode ending at e3.
    const firstRead: AgentEvent[] = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "same task" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "tool_call", toolName: "bash", payload: { file: "a.ts" } }),
    ];
    writeFileSync(tracePath, firstRead.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    const first = await syncTraceIntoStore(store, tracePath, SCOPE);
    expect(first.episodeCount).toBe(1);
    expect(store.listRuns(SCOPE.projectId, SCOPE.repoRoot)).toHaveLength(1);

    // Second sync: two more events arrived (a follow-up prompt + tool_call
    // on the same file). The real episode now spans e1..e5, a superset of
    // the first sync's e1..e3 — not an exact match on last event ID.
    const secondRead: AgentEvent[] = [
      ...firstRead,
      event({ eventId: "e4", sessionId: "s1", eventType: "prompt", payload: { text: "same task, continued" } }),
      event({ eventId: "e5", sessionId: "s1", eventType: "tool_call", toolName: "bash", payload: { file: "a.ts" } }),
    ];
    writeFileSync(tracePath, secondRead.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const second = await syncTraceIntoStore(store, tracePath, SCOPE);
    expect(second.skippedCount).toBe(0);

    const runs = store.listRuns(SCOPE.projectId, SCOPE.repoRoot);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.sourceTraceRef.eventIds).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    store.close();
  });

  it("records recalledProcedureId when the episode contains a recall event", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const events: AgentEvent[] = [
      event({ eventId: "e1", sessionId: "s1", eventType: "session_start" }),
      event({ eventId: "e2", sessionId: "s1", eventType: "prompt", payload: { text: "do something similar" } }),
      event({ eventId: "e3", sessionId: "s1", eventType: "recall", payload: { procedureId: "p1" } }),
      event({ eventId: "e4", sessionId: "s1", eventType: "tool_call", toolName: "bash" }),
    ];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    await syncTraceIntoStore(store, tracePath, SCOPE);
    const runs = store.listRuns(SCOPE.projectId, SCOPE.repoRoot);
    expect(runs[0]?.recalledProcedureId).toBe("p1");
    store.close();
  });

  it("counts failed tool calls in a verified run even though the procedure omits them", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const shell = { sessionId: "s1", toolName: "shell" };
    const events: AgentEvent[] = [
      event({ eventId: "e1", sessionId: "s1", eventType: "prompt", payload: { text: "fix it" } }),
      event({ eventId: "e1b", sessionId: "s1", eventType: "tool_call", toolName: "edit", payload: { file: "a.ts" } }),
      event({ ...shell, eventId: "e2", eventType: "tool_call", arguments: { command: "grep nothing a.ts" } }),
      event({ ...shell, eventId: "e3", eventType: "tool_result", resultStatus: "error", exitCode: 1 }),
      event({ ...shell, eventId: "e4", eventType: "tool_call", arguments: { command: "node verify.js" }, payload: { file: "verify.js" } }),
      event({ ...shell, eventId: "e5", eventType: "tool_result", resultStatus: "success", exitCode: 0 }),
    ];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    await syncTraceIntoStore(store, tracePath, SCOPE);
    expect(store.listRuns(SCOPE.projectId, SCOPE.repoRoot)[0]?.toolCallCount).toBe(3);
    expect(store.list()[0]?.steps).toEqual(["Run `node verify.js`."]);
    store.close();
  });

  const usage = (total: number) => ({ input: total, output: total, reasoning: total, cacheRead: total, cacheWrite: total });

  it("charges each task only its own share of the session's running token total", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const task = (id: string, sessionId: string, total: number): AgentEvent[] => [
      event({ eventId: `${id}1`, sessionId, eventType: "prompt", payload: { text: `task ${id}` } }),
      event({ eventId: `${id}2`, sessionId, eventType: "tool_call", toolName: "shell" }),
      event({ eventId: `${id}3`, sessionId, eventType: "session_checkpoint", tokenUsage: usage(total) }),
    ];
    const events = [...task("a", "s1", 100), ...task("b", "s2", 900), ...task("c", "s1", 130)];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    await syncTraceIntoStore(store, tracePath, SCOPE);
    const used = Object.fromEntries(store.listRuns("/x", "/x").map((run) => [run.intent, run.tokenUsage]));
    expect(used).toEqual({ "task a": usage(100), "task b": usage(900), "task c": usage(30) });
    store.close();
  });

  it("keeps one active memory per task as the trace grows and the task repeats", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    // The files the tasks edit exist, so their memories are not judged stale.
    writeFileSync(join(dir, "a.ts"), "");
    writeFileSync(join(dir, "b.ts"), "");
    const REPO = { projectId: dir, repoRoot: dir };
    const task = (sessionId: string, file: string): AgentEvent[] => [
      event({ eventId: `${sessionId}1`, sessionId, eventType: "prompt", payload: { text: "fix the widget" } }),
      event({ eventId: `${sessionId}2`, sessionId, eventType: "tool_call", toolName: "edit", payload: { file } }),
      event({ eventId: `${sessionId}3`, sessionId, eventType: "tool_call", toolName: "shell", arguments: { command: "pnpm test" } }),
      event({ eventId: `${sessionId}4`, sessionId, eventType: "tool_result", toolName: "shell", exitCode: 0 }),
    ];
    const idle = event({ eventId: "s15", sessionId: "s1", eventType: "session_checkpoint", tokenUsage: usage(1) });
    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    const sync = async (events: AgentEvent[]) => {
      writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
      await syncTraceIntoStore(store, tracePath, REPO);
    };

    await sync(task("s1", "a.ts"));
    const [first] = store.list();
    await sync([...task("s1", "a.ts"), idle]);
    await sync([...task("s1", "a.ts"), idle, ...task("s2", "a.ts")]);
    expect(store.list().map((p) => p.id)).toEqual([first?.id]);
    expect(store.listRuns(dir, dir).map((run) => run.promotedProcedureId)).toEqual([first?.id, first?.id]);

    await sync([...task("s1", "a.ts"), idle, ...task("s2", "a.ts"), ...task("s3", "b.ts")]);
    const active = store.list().filter((p) => p.lifecycleState === "verified" || p.lifecycleState === "active");
    expect(active.map((p) => [p.version, p.supersedes, p.filesTouched])).toEqual([[2, first?.id, ["b.ts"]]]);
    store.close();
  });

  it("dates a run by its last event, corrects runs stored under older rules, and drops empty ones", async () => {
    dir = mkdtempSync(join(tmpdir(), "loopmind-sync-test-"));
    const tracePath = join(dir, "current.jsonl");
    const events: AgentEvent[] = [
      event({ eventId: "e0", sessionId: "s0", eventType: "session_checkpoint", tokenUsage: usage(5) }),
      event({ eventId: "e1", sessionId: "s1", eventType: "prompt", payload: { text: "look around" } }),
      event({ eventId: "e2", sessionId: "s1", eventType: "tool_call", toolName: "shell", timestamp: "2026-12-28T09:00:00.000Z" }),
    ];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    const stale = { scope: SCOPE, intent: "old", verificationStatus: "verified" as const, toolCallCount: 0, eventCount: 1, createdAt: "x" };
    store.insertRun({ ...stale, id: "empty", sessionId: "s0", sourceTraceRef: { traceFilePath: tracePath, eventIds: ["e0"] } });
    store.insertRun({ ...stale, id: "old", sessionId: "s1", sourceTraceRef: { traceFilePath: tracePath, eventIds: ["e1", "e2"] } });

    await syncTraceIntoStore(store, tracePath, SCOPE);
    const runs = store.listRuns("/x", "/x");
    expect(runs.map((r) => [r.intent, r.verificationStatus, r.createdAt])).toEqual([
      ["look around", "unverified", "2026-12-28T09:00:00.000Z"],
    ]);
    expect((await syncTraceIntoStore(store, tracePath, SCOPE)).skippedCount).toBe(1);
    store.close();
  });
});

describe("updateTrustFromRuns", () => {
  it("counts a cheaper verified recall as a success, an unverified one as a failure, and a costlier verified one as neither, without double counting", async () => {
    const store = await ProcedureStore.open(":memory:");
    const now = new Date().toISOString();
    const procedure: Procedure = {
      id: "m1", intent: "t", intentHash: "h", scope: SCOPE, parameters: [], steps: [], filesTouched: [], dependenciesTouched: [],
      verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true }, preconditions: [], sourceTraceRefs: [],
      trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
      lifecycleState: "verified", version: 1, createdAt: now, updatedAt: now,
    };
    store.insert(procedure);
    const run = (id: string, calls: number, extra: Partial<Run>): Run => ({
      id, scope: SCOPE, sessionId: "s", intent: "t", verificationStatus: "verified", toolCallCount: calls, eventCount: 0,
      sourceTraceRef: { traceFilePath: "", eventIds: [] }, createdAt: now, ...extra,
    });
    store.insertRun(run("src", 12, { promotedProcedureId: "m1" }));
    store.insertRun(run("good", 6, { recalledProcedureId: "m1" }));
    store.insertRun(run("costlier", 14, { recalledProcedureId: "m1" }));
    store.insertRun(run("broke", 9, { recalledProcedureId: "m1", verificationStatus: "unverified" }));
    updateTrustFromRuns(store, SCOPE);
    updateTrustFromRuns(store, SCOPE);
    const trust = store.getById("m1")!.trust;
    expect(trust).toMatchObject({ verifiedReuseSuccesses: 1, verifiedReuseFailures: 1, confidence: 0.55 });
    store.close();
  });
});

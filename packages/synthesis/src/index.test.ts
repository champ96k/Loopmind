import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@loopmind/event-protocol";
import { ProcedureStore } from "@loopmind/procedure-store";
import { syncTraceIntoStore } from "./index.js";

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
      event({ ...shell, eventId: "e2", eventType: "tool_call", arguments: { command: "grep nothing a.ts" } }),
      event({ ...shell, eventId: "e3", eventType: "tool_result", resultStatus: "error", exitCode: 1 }),
      event({ ...shell, eventId: "e4", eventType: "tool_call", arguments: { command: "node verify.js" }, payload: { file: "verify.js" } }),
      event({ ...shell, eventId: "e5", eventType: "tool_result", resultStatus: "success", exitCode: 0 }),
    ];
    writeFileSync(tracePath, events.map((e) => JSON.stringify(e)).join("\n") + "\n");

    const store = await ProcedureStore.open(join(dir, "procedures.db"));
    await syncTraceIntoStore(store, tracePath, SCOPE);
    expect(store.listRuns(SCOPE.projectId, SCOPE.repoRoot)[0]?.toolCallCount).toBe(2);
    expect(store.list()[0]?.steps).toEqual(["Run `node verify.js`."]);
    store.close();
  });
});

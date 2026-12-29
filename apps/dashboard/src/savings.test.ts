import { describe, expect, it } from "vitest";
import type { Procedure, Run } from "@loopmind/core";
import { computeSavings } from "./savings.js";

const scope = { projectId: "p", repoRoot: "/r" };
const usage = (ctx: number) => ({ input: ctx, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
const run = (id: string, at: number, extra: Partial<Run> = {}): Run => ({
  id, scope, sessionId: id, intent: "fix it", verificationStatus: "verified", toolCallCount: 10, eventCount: 0,
  tokenUsage: usage(100_000), sourceTraceRef: { traceFilePath: "", eventIds: [] },
  createdAt: new Date(2026, 0, at).toISOString(), ...extra,
});
const withoutUsage = ({ tokenUsage: _unused, ...rest }: Run): Run => rest;
const proc = (id: string, extra: Partial<Procedure> = {}): Procedure => ({
  id, intent: "fix it", intentHash: "h", scope, parameters: [], steps: ["Run `pnpm test`."], filesTouched: ["a.ts"],
  dependenciesTouched: [], verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true }, preconditions: [],
  sourceTraceRefs: [], trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
  lifecycleState: "verified", version: 1, createdAt: "", updatedAt: "", ...extra,
});

describe("computeSavings", () => {
  it("reports nothing when no run used a memory", () => {
    const report = computeSavings([run("a", 1, { promotedProcedureId: "m1" })], [proc("m1")]);
    expect(report).toMatchObject({ recalledRuns: 0, measured: 0, contextSaved: 0, confidence: "none" });
  });

  it("compares a recalled run with the unaided run that made the memory, and keeps the sign", () => {
    const runs = [
      run("src", 1, { promotedProcedureId: "m1", toolCallCount: 12 }),
      run("good", 2, { recalledProcedureId: "m1", toolCallCount: 8, tokenUsage: usage(70_000) }),
      run("bad", 3, { recalledProcedureId: "m1", toolCallCount: 13, tokenUsage: usage(120_000) }),
    ];
    const report = computeSavings(runs, [proc("m1")]);
    expect(report.contextSaved).toBe(30_000 - 20_000);
    expect(report.callsSaved).toBe(4 - 1);
    expect(report).toMatchObject({ cheaper: 1, costlier: 1, measured: 2, confidence: "low" });
    expect(report.series.map((s) => s.cumulative)).toEqual([30_000, 10_000]);
    expect(report.byMemory[0]).toMatchObject({ procedureId: "m1", recalls: 2, cheaper: 1, costlier: 1 });
  });

  it("counts a run made before the memory existed as no baseline, and finds the source through an older version", () => {
    const runs = [
      run("src", 1, { promotedProcedureId: "m1" }),
      run("later", 3, { recalledProcedureId: "m2", tokenUsage: usage(60_000) }),
    ];
    const procedures = [proc("m1", { lifecycleState: "superseded" }), proc("m2", { version: 2, supersedes: "m1" })];
    expect(computeSavings(runs, procedures).contextSaved).toBe(40_000);
    expect(computeSavings([run("later", 3, { recalledProcedureId: "m2" })], procedures).measured).toBe(0);
  });

  it("ignores runs of other tasks and keeps call savings when a run has no token record", () => {
    const runs = [
      run("other", 1, { promotedProcedureId: "m9", toolCallCount: 30 }),
      withoutUsage(run("src", 2, { promotedProcedureId: "m1", toolCallCount: 10 })),
      run("r", 3, { recalledProcedureId: "m1", toolCallCount: 6 }),
    ];
    const report = computeSavings(runs, [proc("m1"), proc("m9")]);
    expect(report).toMatchObject({ measured: 1, measuredWithTokens: 0, callsSaved: 4, contextSaved: 0, confidence: "none" });
  });

  it("leaves out a recalled run that was not the first task of its conversation, and says why", () => {
    const runs = [
      run("src", 1, { promotedProcedureId: "m1", sessionId: "s1" }),
      run("earlier", 2, { sessionId: "s2" }),
      run("later", 3, { sessionId: "s2", recalledProcedureId: "m1", tokenUsage: usage(900_000) }),
    ];
    const report = computeSavings(runs, [proc("m1")]);
    expect(report.measured).toBe(0);
    expect(report.contextSaved).toBe(0);
    expect(report.recalledRuns).toBe(1);
    expect(report.skipped).toEqual([{ runId: "later", reason: "mid-session" }]);
  });

  it("does not use a baseline that was itself mid-session", () => {
    const runs = [
      run("first", 1, { sessionId: "s1" }),
      run("src", 2, { promotedProcedureId: "m1", sessionId: "s1" }),
      run("r", 3, { sessionId: "s2", recalledProcedureId: "m1" }),
    ];
    expect(computeSavings(runs, [proc("m1")]).skipped).toEqual([{ runId: "r", reason: "no-baseline" }]);
  });
});

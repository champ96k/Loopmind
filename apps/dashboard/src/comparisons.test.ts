import { describe, expect, it } from "vitest";
import type { Run } from "@loopmind/core";
import { computeRunComparisons } from "./comparisons.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "r1",
    scope: { projectId: "proj", repoRoot: "/r" },
    sessionId: "ses_1",
    intent: "fix the bug",
    verificationStatus: "verified",
    toolCallCount: 10,
    eventCount: 20,
    sourceTraceRef: { traceFilePath: "/trace.jsonl", eventIds: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("computeRunComparisons", () => {
  it("returns no comparison for the first run of its kind", () => {
    const runs = [makeRun({ id: "r1" })];
    const result = computeRunComparisons(runs);
    expect(result.get("r1")).toEqual({});
  });

  it("compares a later, similarly-worded run against the earliest matching prior run", () => {
    const runs = [
      makeRun({ id: "r1", intent: "find where calculation results are persisted and add a note field", toolCallCount: 20, createdAt: "2026-01-01T00:00:00.000Z" }),
      makeRun({ id: "r2", intent: "find where calculation results are persisted and add a tag field", toolCallCount: 10, createdAt: "2026-01-02T00:00:00.000Z" }),
    ];
    const result = computeRunComparisons(runs);
    expect(result.get("r2")).toEqual({ firstRunId: "r1", toolCallDeltaPercent: -50 });
  });

  it("does not compare runs with unrelated intents", () => {
    const runs = [
      makeRun({ id: "r1", intent: "add a note field to calculations", toolCallCount: 20, createdAt: "2026-01-01T00:00:00.000Z" }),
      makeRun({ id: "r2", intent: "upgrade the build tool configuration", toolCallCount: 5, createdAt: "2026-01-02T00:00:00.000Z" }),
    ];
    const result = computeRunComparisons(runs);
    expect(result.get("r2")).toEqual({});
  });

  it("picks the earliest matching run, not the most recent one", () => {
    const runs = [
      makeRun({ id: "r1", intent: "add a note field to calculations", toolCallCount: 20, createdAt: "2026-01-01T00:00:00.000Z" }),
      makeRun({ id: "r2", intent: "add a tag field to calculations", toolCallCount: 10, createdAt: "2026-01-02T00:00:00.000Z" }),
      makeRun({ id: "r3", intent: "add a location field to calculations", toolCallCount: 8, createdAt: "2026-01-03T00:00:00.000Z" }),
    ];
    const result = computeRunComparisons(runs);
    expect(result.get("r3")?.firstRunId).toBe("r1");
  });
});

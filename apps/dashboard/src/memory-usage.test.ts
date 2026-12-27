import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import type { Procedure } from "@loopmind/core";
import { countStepsUsed, whyThisMemory } from "./memory-usage.js";

function event(overrides: Partial<AgentEvent> & Pick<AgentEvent, "eventId" | "eventType">): AgentEvent {
  return {
    schemaVersion: 3,
    provider: "opencode",
    sessionId: "s1",
    projectId: "",
    repoRoot: "/x",
    timestamp: "2026-12-27T00:00:00.000Z",
    payload: {},
    capturePolicyVersion: 1,
    ...overrides,
  };
}

function procedure(steps: string[]): Procedure {
  return {
    id: "p1",
    intent: "check current progress",
    intentHash: "h1",
    scope: { projectId: "", repoRoot: "/x" },
    parameters: [],
    steps,
    filesTouched: [],
    dependenciesTouched: [],
    verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true },
    preconditions: [],
    sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified",
    version: 1,
    createdAt: "2026-12-27T00:00:00.000Z",
    updatedAt: "2026-12-27T00:00:00.000Z",
  };
}

describe("whyThisMemory", () => {
  it("returns the words shared between the run's intent and the procedure's intent", () => {
    const result = whyThisMemory("check current progress", "check current progress again");
    expect(result.sharedWords.sort()).toEqual(["check", "current", "progress"]);
  });

  it("returns no shared words when intents are unrelated", () => {
    const result = whyThisMemory("fix the login bug", "add a splash screen");
    expect(result.sharedWords).toEqual([]);
  });
});

describe("countStepsUsed", () => {
  it("counts zero used steps when none of the procedure's commands were run", () => {
    const proc = procedure(["Run `git status`.", "Run `pnpm test`."]);
    const events = [event({ eventId: "e1", eventType: "tool_call", toolName: "shell", arguments: { command: "echo hi" } })];
    expect(countStepsUsed(proc, events)).toEqual({ usedSteps: 0, totalSteps: 2 });
  });

  it("counts a step as used when its exact command was run in this episode", () => {
    const proc = procedure(["Run `git status`.", "Run `pnpm test`."]);
    const events = [event({ eventId: "e1", eventType: "tool_call", toolName: "shell", arguments: { command: "git status" } })];
    expect(countStepsUsed(proc, events)).toEqual({ usedSteps: 1, totalSteps: 2 });
  });
});

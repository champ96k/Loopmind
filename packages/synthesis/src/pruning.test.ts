import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import type { TaskEpisode } from "./segmentation.js";
import { pruneDeadEnds } from "./pruning.js";

function event(overrides: Partial<AgentEvent> & Pick<AgentEvent, "eventId" | "eventType">): AgentEvent {
  return {
    schemaVersion: 1,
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

function episode(events: AgentEvent[]): TaskEpisode {
  return { sessionId: "s1", events };
}

describe("pruneDeadEnds", () => {
  it("drops a failed call/result pair whose file is never referenced again", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "bash", payload: { file: "src/dead.ts" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "bash", resultStatus: "error", payload: { file: "src/dead.ts" } }),
      event({ eventId: "e3", eventType: "tool_call", toolName: "bash", payload: { file: "src/live.ts" } }),
      event({ eventId: "e4", eventType: "tool_result", toolName: "bash", resultStatus: "success", payload: { file: "src/live.ts" } }),
    ]);

    const pruned = pruneDeadEnds(ep);
    expect(pruned.events.map((e) => e.eventId)).toEqual(["e3", "e4"]);
  });

  it("keeps a failed call/result pair if the file is referenced again later", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "bash", payload: { file: "src/retry.ts" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "bash", resultStatus: "error", payload: { file: "src/retry.ts" } }),
      event({ eventId: "e3", eventType: "tool_call", toolName: "bash", payload: { file: "src/retry.ts" } }),
      event({ eventId: "e4", eventType: "tool_result", toolName: "bash", resultStatus: "success", payload: { file: "src/retry.ts" } }),
    ]);

    const pruned = pruneDeadEnds(ep);
    expect(pruned.events.map((e) => e.eventId)).toEqual(["e1", "e2", "e3", "e4"]);
  });

  it("keeps successful actions even on files unrelated to later events", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "bash", payload: { file: "src/ambiguous.ts" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "bash", resultStatus: "success", payload: { file: "src/ambiguous.ts" } }),
    ]);

    const pruned = pruneDeadEnds(ep);
    expect(pruned.events.map((e) => e.eventId)).toEqual(["e1", "e2"]);
  });
});

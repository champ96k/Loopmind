import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import { deriveDisplaySteps } from "./steps.js";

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

describe("deriveDisplaySteps", () => {
  it("pairs a tool_call with its following tool_result for status", () => {
    const steps = deriveDisplaySteps([
      event({ eventId: "e1", eventType: "tool_call", toolName: "read", arguments: { path: "lib/main.dart" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "read", resultStatus: "success" }),
      event({ eventId: "e3", eventType: "tool_call", toolName: "shell", arguments: { command: "flutter test" } }),
      event({ eventId: "e4", eventType: "tool_result", toolName: "shell", exitCode: 0 }),
    ]);

    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ index: 1, tool: "Read", label: "lib/main.dart", status: "ok" });
    expect(steps[1]).toMatchObject({ index: 2, tool: "Bash", label: "flutter test", status: "ok" });
  });

  it("marks a step failed on a nonzero exit code or error result", () => {
    const steps = deriveDisplaySteps([
      event({ eventId: "e1", eventType: "tool_call", toolName: "shell", arguments: { command: "flutter test" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "shell", exitCode: 1 }),
    ]);
    expect(steps[0]?.status).toBe("failed");
  });

  it("collapses consecutive identical tool+target calls with a repeat count", () => {
    const steps = deriveDisplaySteps([
      event({ eventId: "e1", eventType: "tool_call", toolName: "edit", arguments: { path: "style.css" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "edit", resultStatus: "success" }),
      event({ eventId: "e3", eventType: "tool_call", toolName: "edit", arguments: { path: "style.css" } }),
      event({ eventId: "e4", eventType: "tool_result", toolName: "edit", resultStatus: "success" }),
    ]);
    expect(steps).toHaveLength(1);
    expect(steps[0]?.label).toBe("style.css (2 times)");
  });

  it("does not collapse calls to the same tool but a different target", () => {
    const steps = deriveDisplaySteps([
      event({ eventId: "e1", eventType: "tool_call", toolName: "read", arguments: { path: "a.ts" } }),
      event({ eventId: "e2", eventType: "tool_call", toolName: "read", arguments: { path: "b.ts" } }),
    ]);
    expect(steps).toHaveLength(2);
  });

  it("leaves status undefined when no matching tool_result exists yet", () => {
    const steps = deriveDisplaySteps([
      event({ eventId: "e1", eventType: "tool_call", toolName: "shell", arguments: { command: "git status" } }),
    ]);
    expect(steps[0]?.status).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import type { TaskEpisode } from "./segmentation.js";
import { classifyVerification } from "./verification.js";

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

describe("classifyVerification", () => {
  it("returns verified when a recognized command succeeds and targets a changed file", () => {
    const ep = episode([
      event({
        eventId: "e1",
        eventType: "tool_call",
        toolName: "bash",
        arguments: { command: "pnpm test src/auth/oauth.ts" },
        payload: { file: "src/auth/oauth.ts" },
      }),
      event({
        eventId: "e2",
        eventType: "tool_result",
        toolName: "bash",
        resultStatus: "success",
        exitCode: 0,
        payload: { file: "src/auth/oauth.ts" },
      }),
    ]);

    const result = classifyVerification(ep);
    expect(result.status).toBe("verified");
    expect(result.relevanceChecked).toBe(true);
    expect(result.command).toBe("pnpm test src/auth/oauth.ts");
  });

  it("returns partially_verified when a recognized command succeeds but relevance cannot be confirmed", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "bash", arguments: { command: "pnpm test" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "bash", resultStatus: "success" }),
    ]);

    const result = classifyVerification(ep);
    expect(result.status).toBe("partially_verified");
    expect(result.relevanceChecked).toBe(false);
  });

  it("returns partially_verified when a recognized command has no confirmable outcome", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "bash", arguments: { command: "pnpm test" } }),
    ]);

    const result = classifyVerification(ep);
    expect(result.status).toBe("partially_verified");
  });

  it("recognizes a custom verify script, not just test/build/lint keywords", () => {
    const ep = episode([
      event({
        eventId: "e1",
        eventType: "tool_call",
        toolName: "bash",
        arguments: { command: "node verify.js" },
        payload: { file: "verify.js" },
      }),
      event({
        eventId: "e2",
        eventType: "tool_result",
        toolName: "bash",
        resultStatus: "success",
        exitCode: 0,
        payload: { file: "verify.js" },
      }),
    ]);

    const result = classifyVerification(ep);
    expect(result.recognizedCommandKind).toBe(true);
    expect(result.status).toBe("verified");
  });

  it("recognizes a verify/check script even when followed by an underscore, not just a dot", () => {
    const ep = episode([
      event({
        eventId: "e1",
        eventType: "tool_call",
        toolName: "bash",
        arguments: { command: "node verify_widget.js" },
        payload: { file: "verify_widget.js" },
      }),
      event({
        eventId: "e2",
        eventType: "tool_result",
        toolName: "bash",
        resultStatus: "success",
        exitCode: 0,
        payload: { file: "verify_widget.js" },
      }),
    ]);

    const result = classifyVerification(ep);
    expect(result.recognizedCommandKind).toBe(true);
    expect(result.status).toBe("verified");
  });

  it("returns unverified when the recognized command failed", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "bash", arguments: { command: "pnpm test" } }),
      event({ eventId: "e2", eventType: "tool_result", toolName: "bash", resultStatus: "error" }),
    ]);

    const result = classifyVerification(ep);
    expect(result.status).toBe("unverified");
  });

  it("returns unverified when no verification evidence exists", () => {
    const ep = episode([
      event({ eventId: "e1", eventType: "tool_call", toolName: "read", arguments: { command: "cat foo.ts" } }),
    ]);

    const result = classifyVerification(ep);
    expect(result.status).toBe("unverified");
    expect(result.recognizedCommandKind).toBe(false);
  });

  it("does not invent a command for a tool_call with no arguments", () => {
    const ep = episode([event({ eventId: "e1", eventType: "tool_call", toolName: "bash" })]);
    const result = classifyVerification(ep);
    expect(result.command).toBeUndefined();
    expect(result.status).toBe("unverified");
  });
});

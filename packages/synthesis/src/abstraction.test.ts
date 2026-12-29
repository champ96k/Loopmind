import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import type { TaskEpisode } from "./segmentation.js";
import { abstractToProcedure } from "./abstraction.js";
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

const SCOPE = { projectId: "proj", repoRoot: "/x" };

describe("abstractToProcedure", () => {
  it("returns null for a non-verified episode", () => {
    const ep: TaskEpisode = { sessionId: "s1", events: [event({ eventId: "e1", eventType: "tool_call" })] };
    const verification = classifyVerification(ep);
    expect(abstractToProcedure(ep, verification, SCOPE, "/trace.jsonl")).toBeNull();
  });

  it("builds steps, intent, and verification only from trace evidence", () => {
    const events: AgentEvent[] = [
      event({ eventId: "e1", eventType: "prompt", payload: { text: "Fix the auth token refresh bug" } }),
      event({
        eventId: "e2",
        eventType: "tool_call",
        toolName: "bash",
        arguments: { command: "grep -r refreshToken src" },
        payload: { file: "src/auth/oauth.ts" },
      }),
      event({ eventId: "e3", eventType: "tool_result", toolName: "bash", resultStatus: "success", payload: { file: "src/auth/oauth.ts" } }),
      event({
        eventId: "e4",
        eventType: "tool_call",
        toolName: "bash",
        arguments: { command: "pnpm test src/auth/oauth.ts" },
        payload: { file: "src/auth/oauth.ts" },
      }),
      event({ eventId: "e5", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: { file: "src/auth/oauth.ts" } }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    const verification = classifyVerification(ep);
    expect(verification.status).toBe("verified");

    const procedure = abstractToProcedure(ep, verification, SCOPE, "/trace.jsonl");
    expect(procedure).not.toBeNull();
    expect(procedure?.intent).toBe("Fix the auth token refresh bug");
    expect(procedure?.steps).toEqual(["Run `grep -r refreshToken src`.", "Run `pnpm test src/auth/oauth.ts`."]);
    expect(procedure?.verification.command).toBe("pnpm test src/auth/oauth.ts");
    expect(procedure?.filesTouched).toEqual(["src/auth/oauth.ts"]);
    expect(procedure?.sourceTraceRefs).toEqual([{ traceFilePath: "/trace.jsonl", eventIds: events.map((e) => e.eventId) }]);
    expect(procedure?.lifecycleState).toBe("verified");
  });

  it("never turns a file edit into a step, but still records the file in filesTouched", () => {
    const events: AgentEvent[] = [
      event({ eventId: "e1", eventType: "prompt", payload: { text: "Add a field" } }),
      event({ eventId: "e2", eventType: "tool_call", toolName: "read", payload: { file: "a.ts" } }),
      event({ eventId: "e3", eventType: "tool_result", toolName: "read", resultStatus: "success", payload: { file: "a.ts" } }),
      event({ eventId: "e4", eventType: "tool_call", toolName: "edit", payload: { file: "a.ts" } }),
      event({ eventId: "e5", eventType: "tool_result", toolName: "edit", resultStatus: "success", payload: { file: "a.ts" } }),
      event({ eventId: "e6", eventType: "tool_call", toolName: "read", payload: { file: "b.ts" } }),
      event({ eventId: "e7", eventType: "tool_result", toolName: "read", resultStatus: "success", payload: { file: "b.ts" } }),
      event({ eventId: "e8", eventType: "tool_call", toolName: "edit", payload: { file: "b.ts" } }),
      event({ eventId: "e9", eventType: "tool_result", toolName: "edit", resultStatus: "success", payload: { file: "b.ts" } }),
      event({
        eventId: "e10",
        eventType: "tool_call",
        toolName: "bash",
        arguments: { command: "pnpm test a.ts b.ts" },
        payload: { file: "a.ts" },
      }),
      event({ eventId: "e11", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: { file: "a.ts" } }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    const verification = classifyVerification(ep);
    expect(verification.status).toBe("verified");

    const procedure = abstractToProcedure(ep, verification, SCOPE, "/trace.jsonl");
    expect(procedure?.steps).toEqual(["Run `pnpm test a.ts b.ts`."]);
    expect(procedure?.filesTouched).toEqual(["a.ts", "b.ts"]);
  });

  it("deduplicates repeated commands and preserves first-seen order", () => {
    const events: AgentEvent[] = [
      event({ eventId: "e1", eventType: "prompt", payload: { text: "Verify twice" } }),
      event({ eventId: "e2", eventType: "tool_call", toolName: "bash", arguments: { command: "flutter analyze lib/a.dart" } }),
      event({ eventId: "e3", eventType: "tool_result", toolName: "bash", resultStatus: "success" }),
      event({ eventId: "e4", eventType: "tool_call", toolName: "bash", arguments: { command: "flutter test" } }),
      event({ eventId: "e5", eventType: "tool_result", toolName: "bash", resultStatus: "success" }),
      event({ eventId: "e6", eventType: "tool_call", toolName: "bash", arguments: { command: "flutter analyze lib/a.dart" } }),
      event({ eventId: "e7", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: { file: "lib/a.dart" } }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    const verification = classifyVerification(ep);

    const procedure = abstractToProcedure(ep, verification, SCOPE, "/trace.jsonl");
    expect(procedure?.steps).toEqual(["Run `flutter analyze lib/a.dart`.", "Run `flutter test`."]);
  });

  it("produces the same intentHash for the same intent text", () => {
    const events: AgentEvent[] = [
      event({ eventId: "e1", eventType: "prompt", payload: { text: "Same intent" } }),
      event({ eventId: "e2", eventType: "tool_call", toolName: "bash", arguments: { command: "pnpm test x" }, payload: { file: "x" } }),
      event({ eventId: "e3", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: { file: "x" } }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    const verification = classifyVerification(ep);
    const a = abstractToProcedure(ep, verification, SCOPE, "/trace.jsonl");
    const b = abstractToProcedure(ep, verification, SCOPE, "/trace.jsonl");
    expect(a?.intentHash).toBeDefined();
    expect(a?.intentHash).toBe(b?.intentHash);
  });
});

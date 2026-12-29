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
      event({ eventId: "e1b", eventType: "tool_call", toolName: "edit", payload: { file: "src/auth/oauth.ts" } }),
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
      event({ eventId: "e1b", eventType: "tool_call", toolName: "edit", payload: { file: "lib/a.dart" } }),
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
      event({ eventId: "e1b", eventType: "tool_call", toolName: "edit", payload: { file: "x" } }),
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

  it("titles the memory with the task, not a follow-up, and keeps only useful steps and changed files", () => {
    const shell = (id: string, command: string) => [
      event({ eventId: id, eventType: "tool_call", toolName: "shell", arguments: { command } }),
      event({ eventId: `${id}-result`, eventType: "tool_result", toolName: "shell", exitCode: 0 }),
    ];
    const ep: TaskEpisode = {
      sessionId: "s1",
      promptEventId: "p1",
      events: [
        event({ eventId: "p1", eventType: "prompt", payload: { text: "Fix token refresh dropping the user id" } }),
        ...shell("a", "ls -la && git status; find . -type f | head"),
        ...shell("b", "grep -rn refresh src"),
        ...shell("c", `node -e "${"x".repeat(300)}"`),
        event({ eventId: "r", eventType: "tool_call", toolName: "read", payload: { file: "README.md" } }),
        event({ eventId: "w", eventType: "tool_call", toolName: "edit", payload: { file: "src/auth.ts" } }),
        event({ eventId: "p2", eventType: "prompt", payload: { text: "now run the tests to confirm" } }),
        ...shell("d", "pnpm test"),
      ],
    };
    const procedure = abstractToProcedure(ep, classifyVerification(ep), SCOPE, "/trace.jsonl");
    expect(procedure?.intent).toBe("Fix token refresh dropping the user id");
    expect(procedure?.steps).toEqual(["Run `grep -rn refresh src`.", "Run `pnpm test`."]);
    expect(procedure?.filesTouched).toEqual(["src/auth.ts"]);
  });

  it("keeps only the check from a long command line", () => {
    const command = `${"echo checking the listing; ".repeat(10)}zsh release/build.sh`;
    const ep: TaskEpisode = {
      sessionId: "s1",
      events: [
        event({ eventId: "w", eventType: "tool_call", toolName: "edit", payload: { file: "a.ts" } }),
        event({ eventId: "c", eventType: "tool_call", toolName: "shell", arguments: { command } }),
        event({ eventId: "r", eventType: "tool_result", toolName: "shell", exitCode: 0 }),
      ],
    };
    const procedure = abstractToProcedure(ep, classifyVerification(ep), SCOPE, "/trace.jsonl");
    expect(procedure?.verification.command).toBe("zsh release/build.sh");
    expect(procedure?.steps).toEqual(["Run `zsh release/build.sh`."]);
  });

  it("records files that were only read, so a recipe can say what to read together", () => {
    const events: AgentEvent[] = [
      event({ eventId: "e1", eventType: "prompt", payload: { text: "Add a field" } }),
      event({ eventId: "e2", eventType: "tool_call", toolName: "read", payload: { file: "model.ts" } }),
      event({ eventId: "e3", eventType: "tool_result", toolName: "read", resultStatus: "success", payload: { file: "model.ts" } }),
      event({ eventId: "e4", eventType: "tool_call", toolName: "edit", payload: { file: "a.ts" } }),
      event({ eventId: "e5", eventType: "tool_result", toolName: "edit", resultStatus: "success", payload: { file: "a.ts" } }),
      event({ eventId: "e6", eventType: "tool_call", toolName: "bash", arguments: { command: "pnpm test a.ts" }, payload: {} }),
      event({ eventId: "e7", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: {} }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    const procedure = abstractToProcedure(ep, classifyVerification(ep), SCOPE, "/trace.jsonl");
    expect(procedure?.filesTouched).toEqual(["a.ts"]);
    expect(procedure?.filesRead).toEqual(["model.ts"]);
  });

  it("keeps only reads beside the edited file, and a small literal edit as a fix pattern", () => {
    const events: AgentEvent[] = [
      event({ eventId: "e1", eventType: "prompt", payload: { text: "Add a field" } }),
      event({ eventId: "e2", eventType: "tool_call", toolName: "read", payload: { file: "src/task/repo.ts" } }),
      event({ eventId: "e3", eventType: "tool_call", toolName: "read", payload: { file: "src/other/noise.ts" } }),
      event({ eventId: "e4", eventType: "tool_call", toolName: "read", payload: { file: "src/task/verify_task.js" } }),
      event({
        eventId: "e5",
        eventType: "tool_call",
        toolName: "edit",
        arguments: { oldString: "FIELDS = ['title']", newString: "FIELDS = ['title', 'priority']" },
        payload: { file: "src/task/model.ts" },
      }),
      event({ eventId: "e6", eventType: "tool_result", toolName: "edit", resultStatus: "success", payload: { file: "src/task/model.ts" } }),
      event({ eventId: "e7", eventType: "tool_call", toolName: "bash", arguments: { command: "node src/task/verify_task.js" }, payload: {} }),
      event({ eventId: "e8", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: {} }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    const procedure = abstractToProcedure(ep, classifyVerification(ep), SCOPE, "/trace.jsonl");
    expect(procedure?.filesRead).toEqual(["src/task/repo.ts"]);
    expect(procedure?.changes).toEqual([
      { file: "src/task/model.ts", from: "FIELDS = ['title']", to: "FIELDS = ['title', 'priority']" },
    ]);
  });

  it("drops multi-line and oversized edits instead of carrying them", () => {
    const edit = (id: string, from: string, to: string): AgentEvent[] => [
      event({ eventId: id, eventType: "tool_call", toolName: "edit", arguments: { oldString: from, newString: to }, payload: { file: "a.ts" } }),
      event({ eventId: `${id}r`, eventType: "tool_result", toolName: "edit", resultStatus: "success", payload: { file: "a.ts" } }),
    ];
    const events: AgentEvent[] = [
      event({ eventId: "p", eventType: "prompt", payload: { text: "Edit" } }),
      ...edit("m", "a\nb", "c"),
      ...edit("big", "x".repeat(200), "y"),
      event({ eventId: "t", eventType: "tool_call", toolName: "bash", arguments: { command: "pnpm test a.ts" }, payload: {} }),
      event({ eventId: "tr", eventType: "tool_result", toolName: "bash", resultStatus: "success", exitCode: 0, payload: {} }),
    ];
    const ep: TaskEpisode = { sessionId: "s1", events };
    expect(abstractToProcedure(ep, classifyVerification(ep), SCOPE, "/t")?.changes).toEqual([]);
  });
});

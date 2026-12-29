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

function edit(file: string): AgentEvent {
  return event({ eventId: `edit-${file}`, eventType: "tool_call", toolName: "edit", payload: { file } });
}

describe("classifyVerification", () => {
  it("returns verified when a recognized command succeeds and targets a changed file", () => {
    const ep = episode([
      edit("src/auth/oauth.ts"),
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
      edit("src/app.js"),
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
      edit("src/app.js"),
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

  const verify = (id: string, callID: string) =>
    event({
      eventId: id,
      eventType: "tool_call",
      toolName: "shell",
      arguments: { command: "node verify.js" },
      payload: { file: "verify.js", properties: { callID } },
    });
  const result = (id: string, callID: string, exitCode?: number) =>
    event({
      eventId: id,
      eventType: "tool_result",
      toolName: "shell",
      resultStatus: "success",
      ...(exitCode !== undefined ? { exitCode } : {}),
      payload: { properties: { callID } },
    });

  it("trusts a non-zero exit code over a success status", () => {
    expect(classifyVerification(episode([verify("e1", "a"), result("e2", "a", 1)])).status).toBe("unverified");
  });

  it("does not verify without an observed exit code", () => {
    expect(classifyVerification(episode([verify("e1", "a"), result("e2", "a")])).status).toBe("partially_verified");
  });

  it("pairs parallel calls with their own results", () => {
    const ep = episode([verify("e1", "a"), result("e2", "other", 0), result("e3", "a", 1)]);
    expect(classifyVerification(ep).status).toBe("unverified");
  });

  it("drops an earlier pass when the same command later fails", () => {
    const ep = episode([verify("e1", "a"), result("e2", "a", 0), verify("e3", "b"), result("e4", "b", 1)]);
    expect(classifyVerification(ep).status).toBe("unverified");
  });

  const statusOf = (command: string) =>
    classifyVerification(
      episode([
        edit("src/app.js"),
        event({ eventId: "e1", eventType: "tool_call", toolName: "shell", arguments: { command }, payload: { file: "verify_a.js" } }),
        event({ eventId: "e2", eventType: "tool_result", toolName: "shell", resultStatus: "success", exitCode: 0 }),
      ]),
    ).status;

  it.each([
    "cat verify_a.js",
    "ls; echo ---; cat verify_a.js | head -20",
    "grep -n 'x|y' verify_a.js",
    "git diff verify_a.js",
    "for f in a.js verify_a.js; do echo $f; cat $f; done",
    "test -f verify_a.js",
    "npm install vitest verify_a.js",
    "rm -rf build && mkdir build",
    'echo "a && node verify_a.js"',
  ])("does not count a command that only mentions a check: %s", (command) => {
    expect(statusOf(command)).toBe("unverified");
  });

  it.each([
    "node verify_a.js",
    "cd pkg && CI=1 node verify_a.js 2>&1",
    "cat package.json; node verify_a.js",
    "node verify_a.js && echo ok",
    "echo building; zsh release/build.sh",
    "grep -rn old . || echo none; zsh release/build.sh",
    "(cd pkg && node verify_a.js);",
    "sleep 1 | node verify_a.js",
    "cat verify_a.js && pnpm test",
  ])("verifies when exit 0 proves the check passed: %s", (command) => {
    expect(statusOf(command)).toBe("verified");
  });

  it.each([
    "node verify_a.js; echo done",
    "node verify_a.js | tail -5",
    "node verify_a.js || true",
    "echo start; true || node verify_a.js && echo ok",
    "node verify_a.js &",
    "! node verify_a.js",
    "for f in 1 2; do node verify_a.js; done",
  ])("only partially verifies when exit 0 does not prove the check passed: %s", (command) => {
    expect(statusOf(command)).toBe("partially_verified");
  });

  const check = (id: string, command: string, exitCode: number) => [
    event({ eventId: id, eventType: "tool_call", toolName: "shell", arguments: { command }, payload: { properties: { callID: id } } }),
    event({ eventId: `${id}-result`, eventType: "tool_result", toolName: "shell", exitCode, payload: { properties: { callID: id } } }),
  ];

  it("verifies a check that names no changed file, but records that it did not", () => {
    const found = classifyVerification(episode([edit("src/w.ts"), ...check("a", "pnpm test", 0)]));
    expect([found.status, found.relevanceChecked]).toEqual(["verified", false]);
  });

  it("prefers a check that names a changed file", () => {
    const found = classifyVerification(
      episode([edit("src/w.ts"), ...check("a", "vitest run src/w.ts", 0), ...check("b", "pnpm lint", 0)]),
    );
    expect(found.command).toBe("vitest run src/w.ts");
  });

  it("does not verify a check run without an edit, or before the last edit", () => {
    const read = event({ eventId: "r", eventType: "tool_call", toolName: "read", payload: { file: "verify.js" } });
    expect(classifyVerification(episode([read, ...check("a", "node verify.js", 0)])).status).toBe("partially_verified");
    expect(classifyVerification(episode([...check("a", "pnpm test", 0), edit("a.ts")])).status).toBe("partially_verified");
  });

  it("does not verify while another check is left failing", () => {
    const lintOnly = episode([edit("a.ts"), ...check("a", "pnpm lint", 0), ...check("b", "pnpm test", 1)]);
    expect(classifyVerification(lintOnly).status).toBe("unverified");
    const fixed = episode([...check("a", "vitest run a", 1), edit("a.ts"), ...check("b", "pnpm test", 0)]);
    expect(classifyVerification(fixed).status).toBe("verified");
  });

  describe("piped checks", () => {
    const piped = (extra: Record<string, unknown>) =>
      episode([
        edit("core.js"),
        event({ eventId: "c1", eventType: "tool_call", toolName: "shell", arguments: { command: "npm test 2>&1 | tail -15", ...extra } }),
        event({ eventId: "c2", eventType: "tool_result", toolName: "shell", resultStatus: "success", exitCode: 0 }),
      ]);

    it("cannot prove a piped check passed when pipefail was not applied", () => {
      expect(classifyVerification(piped({})).status).toBe("partially_verified");
    });

    it("counts a piped check as verified when pipefail was applied, because its exit code covers the pipeline", () => {
      const result = classifyVerification(piped({ pipefail: true }));
      expect(result.status).toBe("verified");
      expect(result.pipefail).toBe(true);
    });

    it("still refuses a check followed by another statement, pipefail or not", () => {
      const ep = episode([
        edit("core.js"),
        event({ eventId: "c1", eventType: "tool_call", toolName: "shell", arguments: { command: "npm test | tail; echo done", pipefail: true } }),
        event({ eventId: "c2", eventType: "tool_result", toolName: "shell", resultStatus: "success", exitCode: 0 }),
      ]);
      expect(classifyVerification(ep).status).toBe("partially_verified");
    });
  });
});

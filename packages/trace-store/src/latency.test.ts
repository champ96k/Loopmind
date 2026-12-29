// Latency guard for the recording hook: appending one event must cost far less than the 5 ms warm budget.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@loopmind/event-protocol";
import { TraceWriter } from "./index.js";

const event = (n: number): AgentEvent => ({
  schemaVersion: 1, eventId: `e${n}`, provider: "opencode", sessionId: "s", projectId: "", repoRoot: "/r",
  timestamp: "2026-12-29T00:00:00.000Z", eventType: "tool_call", toolName: "shell", payload: {}, capturePolicyVersion: 1,
});

describe("trace append latency", () => {
  it("p95 stays under the 5 ms warm budget", async () => {
    const writer = new TraceWriter({ filePath: join(mkdtempSync(join(tmpdir(), "trace-perf-")), "current.jsonl") });
    await writer.append(event(0)); // The first append creates the file; the budget is for the warm path.
    const times: number[] = [];
    for (let i = 1; i <= 300; i++) {
      const t = performance.now();
      await writer.append(event(i));
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(5);
  });
});

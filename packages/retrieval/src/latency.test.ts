// Latency guard: hybrid recall must stay well under the budget (p95 < 60 ms warm, < 150 ms cold) at 500 memories.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashIntent, type Procedure } from "@loopmind/core";
import { Retriever } from "./index.js";

const WORDS = "auth token refresh login cache queue parser render config route model field store retry upload export import sync theme".split(" ");
const pick = (i: number, n: number) => Array.from({ length: n }, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(" ");
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;

function procedure(i: number): Procedure {
  const intent = `fix ${pick(i, 4)} bug number ${i}`;
  return {
    id: randomUUID(), intent, intentHash: hashIntent(intent), scope: { projectId: "p", repoRoot: "/r" }, parameters: [], steps: [],
    filesTouched: [`src/${pick(i, 1)}.ts`], dependenciesTouched: [], verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true },
    preconditions: [], sourceTraceRefs: [], trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified", version: 1, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("hybrid recall latency", () => {
  it("stays within budget at 500 memories", async () => {
    const memories = Array.from({ length: 500 }, (_, i) => procedure(i));
    const retriever = new Retriever();

    const t0 = performance.now();
    await retriever.search(memories, "fix the auth token refresh bug");
    const cold = performance.now() - t0; // Includes building the keyword and vector index.

    const warm: number[] = [];
    for (let i = 0; i < 200; i++) {
      const t = performance.now();
      await retriever.search(memories, `fix ${pick(i, 3)} bug`);
      warm.push(performance.now() - t);
    }
    retriever.close();
    expect(cold).toBeLessThan(150);
    expect(pct(warm, 0.95)).toBeLessThan(60);
  });
});

#!/usr/bin/env node
// Measures recall latency (cold = first call after open, warm = steady state) and trace-append cost.
//   node tests/perf/run.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Procedure } from "../../packages/core/src/index.ts";

// Workspace packages are not resolvable from tests/, so load their built output by path.
const pkg = (name: string) => import(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "packages", name, "dist", "index.js"));
const { hashIntent, recallProcedure, renderProcedureNote } = await pkg("core");
const { ProcedureStore } = await pkg("procedure-store");
const { TraceWriter } = await pkg("trace-store");

const SIZES = [50, 500];
const WORDS = "auth token refresh login cache queue parser render config route model field store retry upload export import sync theme".split(" ");
const pick = (i: number, n: number) => Array.from({ length: n }, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(" ");
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;

function procedure(i: number, root: string): Procedure {
  const intent = `fix ${pick(i, 4)} bug number ${i}`;
  return {
    id: randomUUID(), intent, intentHash: hashIntent(intent), scope: { projectId: root, repoRoot: root }, parameters: [],
    steps: ["Run `pnpm test`."], filesTouched: [`src/${pick(i, 1)}.ts`], dependenciesTouched: [],
    verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true }, preconditions: [], sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified", version: 1, createdAt: "", updatedAt: "",
  };
}

const dir = mkdtempSync(join(tmpdir(), "loopmind-perf-"));
for (const size of SIZES) {
  const store = await ProcedureStore.open(join(dir, `p${size}.db`));
  for (let i = 0; i < size; i++) store.insert(procedure(i, dir));
  const scope = { projectId: dir, repoRoot: dir };
  const times: number[] = [];
  for (let i = 0; i < 300; i++) {
    const t = performance.now();
    const found = recallProcedure(store, { query: `fix ${pick(i, 3)} problem please`, ...scope });
    if (found) renderProcedureNote(found);
    times.push(performance.now() - t);
  }
  console.log(`recall, ${size} procedures: cold ${times[0]!.toFixed(2)} ms, warm p50 ${pct(times.slice(1), 0.5).toFixed(2)} ms, p95 ${pct(times.slice(1), 0.95).toFixed(2)} ms, p99 ${pct(times.slice(1), 0.99).toFixed(2)} ms (budget p95 60 ms, ceiling 150 ms)`);
  store.close();
}

const writer = new TraceWriter({ filePath: join(dir, "t.jsonl") });
const appends: number[] = [];
for (let i = 0; i < 300; i++) {
  const t = performance.now();
  await writer.append({
    schemaVersion: 1, eventId: randomUUID(), provider: "opencode", sessionId: "s", projectId: "", repoRoot: dir, eventType: "tool_call",
    timestamp: new Date().toISOString(), toolName: "read", arguments: { path: "a.ts" }, payload: {}, capturePolicyVersion: 1,
  });
  appends.push(performance.now() - t);
}
console.log(`trace append: cold ${appends[0]!.toFixed(2)} ms, warm p95 ${pct(appends.slice(1), 0.95).toFixed(2)} ms (budget p95 5 ms, ceiling 20 ms)`);
rmSync(dir, { recursive: true, force: true });

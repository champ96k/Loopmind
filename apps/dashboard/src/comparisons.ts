// Computes a real "against the first run" comparison from existing run history.
import type { Run } from "@loopmind/core";

function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

function lexicalScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const token of a) {
    if (b.has(token)) overlap++;
  }
  return overlap / Math.max(a.size, b.size);
}

// Matches the threshold used for manual recall in apps/mcp-server/src/recall.ts,
// so "the same task class" means the same thing in both places.
const SIMILARITY_THRESHOLD = 0.5;

export interface RunComparison {
  /** The earliest prior run judged to be the same task class, if any. */
  firstRunId?: string;
  /** Percent change in tool-call count vs. that first run. Negative is fewer tool calls (better). */
  toolCallDeltaPercent?: number;
}

/**
 * For each run, finds the earliest prior run (same project, strictly
 * earlier createdAt) whose intent shares at least SIMILARITY_THRESHOLD of
 * its tokens with this run's intent, and reports the percent change in
 * tool-call count against it. Returns no comparison when no earlier
 * similar run exists — never fabricates a number for a run that has
 * nothing real to compare against.
 */
export function computeRunComparisons(runs: Run[]): Map<string, RunComparison> {
  const byTime = [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const tokensByRun = new Map(byTime.map((run) => [run.id, tokenize(run.intent)] as const));
  const result = new Map<string, RunComparison>();

  for (let i = 0; i < byTime.length; i++) {
    const run = byTime[i];
    if (!run) continue;
    const runTokens = tokensByRun.get(run.id);
    if (!runTokens) continue;

    let firstRun: Run | undefined;
    for (let j = 0; j < i; j++) {
      const candidate = byTime[j];
      if (!candidate) continue;
      const candidateTokens = tokensByRun.get(candidate.id);
      if (!candidateTokens) continue;
      if (lexicalScore(runTokens, candidateTokens) >= SIMILARITY_THRESHOLD) {
        firstRun = candidate;
        break;
      }
    }

    if (!firstRun || firstRun.toolCallCount === 0) {
      result.set(run.id, {});
      continue;
    }

    const delta = ((run.toolCallCount - firstRun.toolCallCount) / firstRun.toolCallCount) * 100;
    result.set(run.id, { firstRunId: firstRun.id, toolCallDeltaPercent: Math.round(delta) });
  }

  return result;
}

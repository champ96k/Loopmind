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
  /** Raw tool-call count difference vs. that first run. Negative means fewer tool calls. */
  toolCallDelta?: number;
  /** Raw token-count difference vs. that first run, when both runs have token data. Negative means fewer tokens. */
  tokenDelta?: number;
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

    const toolCallDelta = run.toolCallCount - firstRun.toolCallCount;
    const percent = (toolCallDelta / firstRun.toolCallCount) * 100;
    const tokenDelta =
      run.tokenUsage && firstRun.tokenUsage ? tokenTotal(run.tokenUsage) - tokenTotal(firstRun.tokenUsage) : undefined;

    result.set(run.id, {
      firstRunId: firstRun.id,
      toolCallDeltaPercent: Math.round(percent),
      toolCallDelta,
      ...(tokenDelta !== undefined ? { tokenDelta } : {}),
    });
  }

  return result;
}

// Only "new" tokens (input + output + reasoning) count toward savings.
// cacheRead/cacheWrite reflect re-read prior context, not new work this
// task generated, and including them swamps the real signal — a 3-call
// task's cacheRead alone can be 100x its actual new-token cost.
function tokenTotal(usage: NonNullable<Run["tokenUsage"]>): number {
  return usage.input + usage.output + usage.reasoning;
}

export interface HomeStats {
  toolCallsSaved: number;
  tokensSaved: number;
  runsWithSavings: number;
  mostSimilarIntentGroup?: { intent: string; runCount: number };
}

/**
 * Net change in tool calls and new tokens across runs that were given a
 * recalled memory and had a comparable earlier run. Positive means saved,
 * negative means the recalled runs cost more. Counting only wins would
 * overstate: controlled A/B runs showed recall wins and losses roughly
 * cancel on cheap tasks. mostSimilarIntentGroup is the largest group of
 * lexically-similar run intents, as a proxy for "most repeated task,"
 * since there is no recall-at-runtime history to rank by actual reuse.
 */
export function computeHomeStats(runs: Run[], comparisons: Map<string, RunComparison>): HomeStats {
  let toolCallsSaved = 0;
  let tokensSaved = 0;
  let runsWithSavings = 0;

  // Net, and only for runs that were handed a memory: a run that cost more than its
  // earlier match subtracts, and a run nothing was recalled for is not Loopmind's doing.
  for (const run of runs) {
    const comparison = comparisons.get(run.id);
    if (!run.recalledProcedureId || !comparison || comparison.toolCallDelta === undefined) continue;
    toolCallsSaved += -comparison.toolCallDelta;
    if (comparison.tokenDelta !== undefined) tokensSaved += -comparison.tokenDelta;
    runsWithSavings++;
  }

  const groups = new Map<string, number>();
  for (const comparison of comparisons.values()) {
    if (!comparison.firstRunId) continue;
    groups.set(comparison.firstRunId, (groups.get(comparison.firstRunId) ?? 0) + 1);
  }
  let mostSimilarIntentGroup: HomeStats["mostSimilarIntentGroup"];
  let maxCount = 0;
  for (const [firstRunId, count] of groups) {
    if (count > maxCount) {
      const run = runs.find((r) => r.id === firstRunId);
      if (run) {
        maxCount = count;
        mostSimilarIntentGroup = { intent: run.intent, runCount: count + 1 };
      }
    }
  }

  return { toolCallsSaved, tokensSaved, runsWithSavings, ...(mostSimilarIntentGroup ? { mostSimilarIntentGroup } : {}) };
}

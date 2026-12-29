// Measures what recalled memories saved, from the runs Loopmind recorded. Nothing here is estimated
// from a formula or hard-coded: every number is a difference between two recorded runs.
//
// A recalled run is compared with the unaided runs of the same task lineage: runs that were not handed
// a memory and that produced the memory (or one of its earlier versions). That is a single noisy baseline,
// so the report also says how many comparisons it rests on.
import { renderProcedureNote, type Procedure, type Run } from "@loopmind/core";

export interface RecallSaving {
  runId: string;
  intent: string;
  createdAt: string;
  procedureId: string;
  procedureIntent: string;
  /** How many unaided runs the baseline averages. */
  baselineRuns: number;
  baselineCalls: number;
  actualCalls: number;
  callsSaved: number;
  /** Context sent (input + cache), undefined when either side has no token record. */
  baselineContext?: number;
  actualContext?: number;
  contextSaved?: number;
  /** Rough size of the note the agent was given, in tokens (4 characters each). Already part of actualContext. */
  noteTokens: number;
}

export interface MemorySaving {
  procedureId: string;
  intent: string;
  recalls: number;
  cheaper: number;
  costlier: number;
  contextSaved: number;
  callsSaved: number;
}

export type Confidence = "none" | "low" | "fair" | "good";

/**
 * Why a recalled run is not in the totals.
 * `mid-session`: it ran after earlier tasks in the same conversation, so every request re-sent that history; its
 *   context would dwarf the baseline's whatever the memory did (one real run sent 64k per call against 16k).
 * `no-baseline`: no earlier unaided run of this task started a fresh session to compare against.
 */
export type SkipReason = "mid-session" | "no-baseline";

export interface SavingsReport {
  recalledRuns: number;
  /** Recalled runs that could be compared with an unaided run. */
  measured: number;
  /** Measured runs with token records on both sides. */
  measuredWithTokens: number;
  contextSaved: number;
  callsSaved: number;
  cheaper: number;
  costlier: number;
  same: number;
  avgNoteTokens: number;
  confidence: Confidence;
  series: Array<{ at: string; runId: string; contextSaved: number; cumulative: number }>;
  byMemory: MemorySaving[];
  items: RecallSaving[];
  /** Recalled runs left out of the totals, with the reason, so the dashboard can say why. */
  skipped: Array<{ runId: string; reason: SkipReason }>;
}

export const contextSent = (usage: Run["tokenUsage"]): number | undefined =>
  usage ? usage.input + usage.cacheRead + usage.cacheWrite : undefined;

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Groups every version of a task's memory under one key, so an old version's source run still counts. */
function lineageKeys(procedures: Procedure[]): Map<string, string> {
  const parent = new Map<string, string>(procedures.map((p) => [p.id, p.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  for (const p of procedures) if (p.supersedes && parent.has(p.supersedes)) parent.set(find(p.id), find(p.supersedes));
  return new Map(procedures.map((p) => [p.id, find(p.id)]));
}

export function confidenceFor(measuredWithTokens: number): Confidence {
  if (measuredWithTokens === 0) return "none";
  if (measuredWithTokens < 5) return "low";
  if (measuredWithTokens < 15) return "fair";
  return "good";
}

export function computeSavings(runs: Run[], procedures: Procedure[]): SavingsReport {
  const byId = new Map(procedures.map((p) => [p.id, p]));
  const lineage = lineageKeys(procedures);
  const ordered = [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const recalled = ordered.filter((r) => r.recalledProcedureId && byId.has(r.recalledProcedureId));

  // A run is comparable only if it opened its conversation: later tasks in a session carry the whole history.
  const seenSessions = new Set<string>();
  const opensSession = new Set<string>();
  for (const r of ordered) {
    if (!seenSessions.has(r.sessionId)) opensSession.add(r.id);
    seenSessions.add(r.sessionId);
  }

  const items: RecallSaving[] = [];
  const skipped: SavingsReport["skipped"] = [];
  for (const run of recalled) {
    if (!opensSession.has(run.id)) {
      skipped.push({ runId: run.id, reason: "mid-session" });
      continue;
    }
    const procedure = byId.get(run.recalledProcedureId!)!;
    const group = lineage.get(procedure.id);
    const baseline = ordered.filter(
      (r) =>
        !r.recalledProcedureId &&
        opensSession.has(r.id) &&
        r.verificationStatus !== "unverified" &&
        r.createdAt < run.createdAt &&
        r.promotedProcedureId !== undefined &&
        lineage.get(r.promotedProcedureId) === group,
    );
    if (baseline.length === 0) {
      skipped.push({ runId: run.id, reason: "no-baseline" });
      continue;
    }

    const baselineCalls = mean(baseline.map((r) => r.toolCallCount));
    const baseCtx = baseline.map((r) => contextSent(r.tokenUsage)).filter((n): n is number => n !== undefined);
    const actualContext = contextSent(run.tokenUsage);
    const item: RecallSaving = {
      runId: run.id,
      intent: run.intent,
      createdAt: run.createdAt,
      procedureId: procedure.id,
      procedureIntent: procedure.intent,
      baselineRuns: baseline.length,
      baselineCalls: Math.round(baselineCalls * 10) / 10,
      actualCalls: run.toolCallCount,
      callsSaved: Math.round((baselineCalls - run.toolCallCount) * 10) / 10,
      noteTokens: Math.ceil(renderProcedureNote(procedure).length / 4),
    };
    if (baseCtx.length > 0 && actualContext !== undefined) {
      const baselineContext = Math.round(mean(baseCtx));
      item.baselineContext = baselineContext;
      item.actualContext = actualContext;
      item.contextSaved = baselineContext - actualContext;
    }
    items.push(item);
  }

  const withTokens = items.filter((i) => i.contextSaved !== undefined);
  let cumulative = 0;
  const series = withTokens.map((i) => {
    cumulative += i.contextSaved!;
    return { at: i.createdAt, runId: i.runId, contextSaved: i.contextSaved!, cumulative };
  });

  const memories = new Map<string, MemorySaving>();
  for (const i of items) {
    const m = memories.get(i.procedureId) ?? {
      procedureId: i.procedureId,
      intent: i.procedureIntent,
      recalls: 0,
      cheaper: 0,
      costlier: 0,
      contextSaved: 0,
      callsSaved: 0,
    };
    m.recalls++;
    m.callsSaved += i.callsSaved;
    if (i.contextSaved !== undefined) {
      m.contextSaved += i.contextSaved;
      if (i.contextSaved > 0) m.cheaper++;
      else if (i.contextSaved < 0) m.costlier++;
    }
    memories.set(i.procedureId, m);
  }

  return {
    recalledRuns: recalled.length,
    measured: items.length,
    measuredWithTokens: withTokens.length,
    contextSaved: withTokens.reduce((s, i) => s + i.contextSaved!, 0),
    callsSaved: Math.round(items.reduce((s, i) => s + i.callsSaved, 0) * 10) / 10,
    cheaper: withTokens.filter((i) => i.contextSaved! > 0).length,
    costlier: withTokens.filter((i) => i.contextSaved! < 0).length,
    same: withTokens.filter((i) => i.contextSaved === 0).length,
    avgNoteTokens: items.length === 0 ? 0 : Math.round(mean(items.map((i) => i.noteTokens))),
    confidence: confidenceFor(withTokens.length),
    series,
    byMemory: [...memories.values()].sort((a, b) => b.contextSaved - a.contextSaved),
    items: [...items].reverse(),
    skipped,
  };
}

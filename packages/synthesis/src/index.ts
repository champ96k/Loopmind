// Segmentation, verification, pruning, and abstraction of traces into procedures.
import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@loopmind/event-protocol";
import type { Procedure, Run, RunTokenUsage } from "@loopmind/core";
import type { ProcedureStore } from "@loopmind/procedure-store";
import { readTrace } from "@loopmind/trace-store";
import { episodePrompt, segmentIntoTaskEpisodes, type TaskEpisode } from "./segmentation.js";
import { classifyVerification, type VerificationEvidence } from "./verification.js";
import { pruneDeadEnds } from "./pruning.js";
import { abstractToProcedure } from "./abstraction.js";
import { refreshLifecycle } from "./lifecycle.js";
import { changedFiles } from "./edits.js";

export { segmentIntoTaskEpisodes, type TaskEpisode } from "./segmentation.js";
export { classifyVerification, type VerificationEvidence } from "./verification.js";
export { pruneDeadEnds } from "./pruning.js";
export { abstractToProcedure } from "./abstraction.js";
export { refreshLifecycle, staleRecallRate, type LifecycleChange } from "./lifecycle.js";

export interface SynthesisResult {
  episode: TaskEpisode;
  verification: VerificationEvidence;
  procedure: Procedure | null;
}

/**
 * Runs the full Phase 1 synthesis pipeline over a trace: segment into task
 * episodes, classify each episode's verification strength, prune dead ends
 * from verified episodes only, and abstract verified episodes into
 * procedures. Only episodes classified as fully `verified` produce a
 * procedure — partially verified and unverified episodes are reported but
 * never promoted, per the PRD's promotion gate.
 */
export function synthesizeProcedures(
  events: AgentEvent[],
  scope: { projectId: string; repoRoot: string },
  traceFilePath: string,
): SynthesisResult[] {
  const episodes = segmentIntoTaskEpisodes(events);

  return episodes.map((episode) => {
    const verification = classifyVerification(episode);
    if (verification.status !== "verified") {
      return { episode, verification, procedure: null };
    }

    const pruned = pruneDeadEnds(episode);
    const procedure = abstractToProcedure(pruned, verification, scope, traceFilePath);
    return { episode, verification, procedure };
  });
}

function episodeToolCallCount(episode: TaskEpisode): number {
  return episode.events.filter((e) => e.eventType === "tool_call").length;
}

/**
 * Tokens this episode used. OpenCode reports running totals for the whole
 * session, so the total from before the episode is subtracted.
 */
function episodeTokenUsage(episode: TaskEpisode, events: AgentEvent[]): RunTokenUsage | undefined {
  const lastUsage = (candidates: AgentEvent[]) =>
    candidates.filter((e) => e.eventType === "session_checkpoint" && e.tokenUsage !== undefined).at(-1)?.tokenUsage;

  const end = lastUsage(episode.events);
  const firstEventId = episode.events[0]?.eventId;
  const earlier = events.slice(0, events.findIndex((e) => e.eventId === firstEventId));
  const start = lastUsage(earlier.filter((e) => e.sessionId === episode.sessionId));
  if (!end || !start) return end;
  return {
    input: end.input - start.input,
    output: end.output - start.output,
    reasoning: end.reasoning - start.reasoning,
    cacheRead: end.cacheRead - start.cacheRead,
    cacheWrite: end.cacheWrite - start.cacheWrite,
  };
}

function episodeRecalledProcedureId(episode: TaskEpisode): string | undefined {
  const recall = episode.events.find((e) => e.eventType === "recall");
  const procedureId = recall?.payload.procedureId;
  return typeof procedureId === "string" ? procedureId : undefined;
}

/**
 * Stores a promoted procedure and returns the ID to reference. A task that
 * is already remembered is not stored twice: the same content keeps the
 * existing procedure, and different content replaces it as a new version.
 */
function storeProcedure(
  store: ProcedureStore,
  next: Procedure,
  replacedRuns: Run[],
  recalledId?: string,
): { id: string; isNew: boolean } {
  const replacedIds = new Set(replacedRuns.map((run) => run.promotedProcedureId));
  const live = (p: Procedure) => p.lifecycleState !== "superseded" && p.lifecycleState !== "rejected";
  const candidates = store.listByProject(next.scope.projectId, next.scope.repoRoot).filter(live);
  // A stale or degraded memory that this task recalled and then worked around is repaired by the new run:
  // the new procedure becomes the next version and the old one stays on record as superseded.
  const repairable = (p: Procedure) => p.id === recalledId && (p.lifecycleState === "stale" || p.lifecycleState === "degraded");
  const previous = candidates.find((p) => p.intentHash === next.intentHash || replacedIds.has(p.id) || repairable(p));
  if (!previous) {
    store.insert(next);
    return { id: next.id, isNew: true };
  }

  const content = (p: Procedure) => JSON.stringify([p.intentHash, p.steps, p.filesTouched, p.verification.command, p.changes ?? []]);
  if (content(previous) === content(next) && previous.lifecycleState !== "stale" && previous.lifecycleState !== "degraded") {
    return { id: previous.id, isNew: false };
  }
  store.supersede(previous.id, { ...next, version: previous.version + 1, supersedes: previous.id });
  return { id: next.id, isNew: true };
}

/**
 * Recomputes every procedure's reuse counts and confidence from the runs that
 * recalled it. A recall counts as a success when that run was verified and used
 * fewer tool calls than the run the memory came from; otherwise a failure.
 * Derived from the runs table each time, so syncing twice never double counts.
 */
export function updateTrustFromRuns(store: ProcedureStore, scope: { projectId: string; repoRoot: string }): void {
  const runs = store.listRuns(scope.projectId, scope.repoRoot);
  for (const procedure of store.listByProject(scope.projectId, scope.repoRoot)) {
    const originalCost = Math.max(0, ...runs.filter((r) => r.promotedProcedureId === procedure.id).map((r) => r.toolCallCount));
    const reuses = runs.filter((r) => r.recalledProcedureId === procedure.id);
    const successes = reuses.filter((r) => r.verificationStatus === "verified" && r.toolCallCount < originalCost).length;
    // A reuse only counts against the memory when the failed task was about the same code. A run that failed after
    // editing other files says nothing about this memory (related-failure attribution).
    const failures = reuses.filter((r) => r.verificationStatus === "unverified" && touchesSameCode(r, procedure)).length;
    const prior = procedure.verification.relevanceChecked ? 0.6 : 0.4;
    const confidence = Math.round(((prior * 2 + successes) / (2 + successes + failures)) * 100) / 100;
    const { trust } = procedure;
    if (trust.verifiedReuseSuccesses === successes && trust.verifiedReuseFailures === failures && trust.confidence === confidence) continue;
    store.setTrust(procedure.id, { ...trust, confidence, verifiedReuseSuccesses: successes, verifiedReuseFailures: failures });
  }
}

/** Whether a task edited any file the memory covers. Runs stored before files were recorded count as related. */
export function touchesSameCode(run: Run, procedure: Procedure): boolean {
  if (run.filesTouched === undefined) return true;
  const covered = new Set(procedure.filesTouched);
  return run.filesTouched.some((file) => covered.has(file));
}

export interface SyncResult {
  episodeCount: number;
  skippedCount: number;
  promotedCount: number;
  verifiedCount: number;
  partiallyVerifiedCount: number;
  unverifiedCount: number;
}

/**
 * Reads a trace file, synthesizes it, and records one Run per episode plus
 * any promoted Procedures into `store` — skipping episodes already
 * recorded from a prior call. Shared by the CLI's `synthesize` command and
 * the dashboard's auto-sync, so both apply the exact same dedup rule.
 *
 * Re-syncing a trace file that is still being appended to mid-session (the
 * dashboard's case, since it syncs on every page load) can make
 * `segmentIntoTaskEpisodes` draw a different episode boundary than a prior
 * sync did, because `mergeFollowUps` decides whether to merge a follow-up
 * prompt based on which files the predecessor episode has touched *so
 * far* — and that set grows as more events arrive. A prior partial read
 * can therefore end up with an episode whose event set only partially
 * overlaps a differently-shaped episode from a fuller, later read, rather
 * than exactly matching it. Matching only on "last event ID identical" (as
 * before) misses this and inserts a second, overlapping Run instead of
 * recognizing it as the same episode with more events now. The fix: treat
 * any new episode that shares at least one event ID with an existing
 * stored run (same trace file, same session) as an update to that run —
 * delete the old row and insert the new one — rather than a new run.
 * Safe to call repeatedly, including on every dashboard page load.
 */
export async function syncTraceIntoStore(
  store: ProcedureStore,
  tracePath: string,
  scope: { projectId: string; repoRoot: string },
): Promise<SyncResult> {
  const { events } = await readTrace(tracePath);
  if (events.length === 0) {
    return { episodeCount: 0, skippedCount: 0, promotedCount: 0, verifiedCount: 0, partiallyVerifiedCount: 0, unverifiedCount: 0 };
  }

  const results = synthesizeProcedures(events, scope, tracePath);

  const existingRuns = store
    .listRuns(scope.projectId, scope.repoRoot)
    .filter((run) => run.sourceTraceRef.traceFilePath === tracePath);

  const episodes = results.filter(({ episode }) =>
    episode.events.some((e) => e.eventType === "prompt" || e.eventType === "tool_call"),
  );

  // Remove runs stored for sessions Loopmind joined too late to see a prompt or tool call.
  const taskEventIds = new Set(episodes.flatMap(({ episode }) => episode.events.map((e) => e.eventId)));
  for (const run of existingRuns.filter((r) => !r.sourceTraceRef.eventIds.some((id) => taskEventIds.has(id)))) {
    store.deleteRun(run.id);
  }

  let promotedCount = 0;
  let skippedCount = 0;
  for (const result of episodes) {
    const episodeEventIds = new Set(result.episode.events.map((e) => e.eventId));
    const lastEvent = result.episode.events.at(-1);
    const createdAt = lastEvent?.timestamp ?? new Date().toISOString();

    const intent = episodePrompt(result.episode) ?? "(no prompt text captured)";

    const overlapping = existingRuns.filter((run) =>
      run.sourceTraceRef.eventIds.some((id) => episodeEventIds.has(id)),
    );
    // Title, status and time are compared too, so runs stored under older rules are corrected.
    const exactMatch = overlapping.find(
      (run) =>
        run.sourceTraceRef.eventIds.at(-1) === lastEvent?.eventId &&
        run.intent === intent &&
        run.verificationStatus === result.verification.status &&
        run.createdAt === createdAt,
    );
    if (exactMatch) {
      skippedCount++;
      continue;
    }

    // A stale overlapping run that already promoted a procedure must not be
    // silently deleted unless this new episode re-promotes one of its own —
    // procedures are referenced by run ID elsewhere (dashboard links,
    // recall history) and are never edited in place once stored.
    const stillNeeded = overlapping.find((run) => run.promotedProcedureId && !result.procedure);
    if (stillNeeded) {
      skippedCount++;
      continue;
    }

    for (const stale of overlapping) {
      store.deleteRun(stale.id);
      existingRuns.splice(existingRuns.indexOf(stale), 1);
    }

    const tokenUsage = episodeTokenUsage(result.episode, events);
    const recalledProcedureId = episodeRecalledProcedureId(result.episode);
    const stored = result.procedure ? storeProcedure(store, result.procedure, overlapping, recalledProcedureId) : undefined;
    if (stored?.isNew) promotedCount++;
    const run: Run = {
      id: randomUUID(),
      scope,
      sessionId: result.episode.sessionId,
      intent,
      verificationStatus: result.verification.status,
      toolCallCount: episodeToolCallCount(result.episode),
      eventCount: result.episode.events.length,
      ...(tokenUsage ? { tokenUsage } : {}),
      ...(stored ? { promotedProcedureId: stored.id } : {}),
      ...(recalledProcedureId ? { recalledProcedureId } : {}),
      filesTouched: changedFiles(result.episode.events),
      sourceTraceRef: { traceFilePath: tracePath, eventIds: result.episode.events.map((e) => e.eventId) },
      createdAt,
    };
    store.insertRun(run);
    existingRuns.push(run);
  }

  updateTrustFromRuns(store, scope);
  refreshLifecycle(store, scope);

  return {
    episodeCount: episodes.length,
    skippedCount,
    promotedCount,
    verifiedCount: episodes.filter((r) => r.verification.status === "verified").length,
    partiallyVerifiedCount: episodes.filter((r) => r.verification.status === "partially_verified").length,
    unverifiedCount: episodes.filter((r) => r.verification.status === "unverified").length,
  };
}

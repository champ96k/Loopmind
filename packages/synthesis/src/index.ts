// Segmentation, verification, pruning, and abstraction of traces into procedures.
import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@loopmind/event-protocol";
import type { Procedure, Run, RunTokenUsage } from "@loopmind/core";
import type { ProcedureStore } from "@loopmind/procedure-store";
import { readTrace } from "@loopmind/trace-store";
import { segmentIntoTaskEpisodes, type TaskEpisode } from "./segmentation.js";
import { classifyVerification, type VerificationEvidence } from "./verification.js";
import { pruneDeadEnds } from "./pruning.js";
import { abstractToProcedure } from "./abstraction.js";

export { segmentIntoTaskEpisodes, type TaskEpisode } from "./segmentation.js";
export { classifyVerification, type VerificationEvidence } from "./verification.js";
export { pruneDeadEnds } from "./pruning.js";
export { abstractToProcedure } from "./abstraction.js";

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
    return { episode: pruned, verification, procedure };
  });
}

function episodeIntent(episode: TaskEpisode): string {
  const promptEvent = [...episode.events].reverse().find((e) => e.eventType === "prompt");
  const promptText = promptEvent && typeof promptEvent.payload.text === "string" ? promptEvent.payload.text : undefined;
  return promptText?.trim() ?? "(no prompt text captured)";
}

function episodeToolCallCount(episode: TaskEpisode): number {
  return episode.events.filter((e) => e.eventType === "tool_call").length;
}

function episodeTokenUsage(episode: TaskEpisode): RunTokenUsage | undefined {
  const checkpoints = episode.events.filter(
    (e): e is AgentEvent & { tokenUsage: RunTokenUsage } => e.eventType === "session_checkpoint" && e.tokenUsage !== undefined,
  );
  return checkpoints.at(-1)?.tokenUsage;
}

function episodeRecalledProcedureId(episode: TaskEpisode): string | undefined {
  const recall = episode.events.find((e) => e.eventType === "recall");
  const procedureId = recall?.payload.procedureId;
  return typeof procedureId === "string" ? procedureId : undefined;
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

  let promotedCount = 0;
  let skippedCount = 0;
  for (const result of results) {
    const episodeEventIds = new Set(result.episode.events.map((e) => e.eventId));
    const lastEventId = result.episode.events.at(-1)?.eventId;

    const overlapping = existingRuns.filter((run) =>
      run.sourceTraceRef.eventIds.some((id) => episodeEventIds.has(id)),
    );
    const exactMatch = overlapping.find((run) => run.sourceTraceRef.eventIds.at(-1) === lastEventId);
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

    const tokenUsage = episodeTokenUsage(result.episode);
    const recalledProcedureId = episodeRecalledProcedureId(result.episode);
    const run: Run = {
      id: randomUUID(),
      scope,
      sessionId: result.episode.sessionId,
      intent: episodeIntent(result.episode),
      verificationStatus: result.verification.status,
      toolCallCount: episodeToolCallCount(result.episode),
      eventCount: result.episode.events.length,
      ...(tokenUsage ? { tokenUsage } : {}),
      ...(result.procedure ? { promotedProcedureId: result.procedure.id } : {}),
      ...(recalledProcedureId ? { recalledProcedureId } : {}),
      sourceTraceRef: { traceFilePath: tracePath, eventIds: result.episode.events.map((e) => e.eventId) },
      createdAt: new Date().toISOString(),
    };
    store.insertRun(run);
    existingRuns.push(run);

    if (result.procedure) {
      store.insert(result.procedure);
      promotedCount++;
    }
  }

  return {
    episodeCount: results.length,
    skippedCount,
    promotedCount,
    verifiedCount: results.filter((r) => r.verification.status === "verified").length,
    partiallyVerifiedCount: results.filter((r) => r.verification.status === "partially_verified").length,
    unverifiedCount: results.filter((r) => r.verification.status === "unverified").length,
  };
}

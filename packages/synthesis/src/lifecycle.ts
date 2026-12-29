// Moves procedures between lifecycle states from evidence: do their preconditions still hold, and did reuse work.
import { checkPreconditions, type Procedure, type ProcedureLifecycleState, type Run } from "@loopmind/core";
import type { ProcedureStore } from "@loopmind/procedure-store";

/** Failed reuses (attributed to the memory) at which it is taken out of recall, if they outnumber successes. */
export const DEGRADE_AFTER_FAILURES = 2;

export interface LifecycleChange {
  procedureId: string;
  from: ProcedureLifecycleState;
  to: ProcedureLifecycleState;
  reason: string;
}

/** What state a procedure should be in, and why, given the project as it is now. */
export function desiredState(procedure: Procedure, repoRoot: string): { state: ProcedureLifecycleState; reason: string } | undefined {
  const { lifecycleState: current, trust } = procedure;
  if (current === "superseded") return undefined; // Replaced by a newer version; never revived.
  if (trust.manualRejection) return { state: "rejected", reason: "rejected by the user" };
  if (current === "rejected") return undefined;
  if (trust.manualPin) return { state: current === "stale" || current === "degraded" ? "verified" : current, reason: "pinned by the user" };

  const preconditions = checkPreconditions(procedure, repoRoot);
  if (!preconditions.ok) {
    const first = preconditions.failed[0]!;
    const what = first.kind === "pattern_present" ? "its code pattern is gone" : first.kind === "path_exists" ? `${first.value} is missing` : `${first.kind} no longer holds`;
    return { state: "stale", reason: `${what} (${preconditions.failed.length} precondition${preconditions.failed.length === 1 ? "" : "s"} failed)` };
  }
  if (trust.verifiedReuseFailures >= DEGRADE_AFTER_FAILURES && trust.verifiedReuseFailures > trust.verifiedReuseSuccesses) {
    return { state: "degraded", reason: `${trust.verifiedReuseFailures} failed reuses against ${trust.verifiedReuseSuccesses} successes` };
  }
  if (trust.verifiedReuseSuccesses >= 1) return { state: "active", reason: `${trust.verifiedReuseSuccesses} verified reuse(s)` };
  return { state: "verified", reason: "preconditions hold" };
}

/**
 * Re-evaluates every live procedure of the project and records each state change in the lifecycle log.
 * Safe to call as often as wanted: a procedure already in its desired state is left alone.
 */
export function refreshLifecycle(store: ProcedureStore, scope: { projectId: string; repoRoot: string }): LifecycleChange[] {
  const changes: LifecycleChange[] = [];
  for (const procedure of store.listByProject(scope.projectId, scope.repoRoot)) {
    // A candidate has not been verified yet, so only the user (or promotion) moves it.
    if (procedure.lifecycleState === "candidate") continue;
    const wanted = desiredState(procedure, scope.repoRoot);
    if (!wanted || wanted.state === procedure.lifecycleState) continue;
    store.setLifecycleState(procedure.id, wanted.state, wanted.reason);
    changes.push({ procedureId: procedure.id, from: procedure.lifecycleState, to: wanted.state, reason: wanted.reason });
  }
  return changes;
}

/**
 * Share of recalls that handed the agent a memory whose preconditions no longer hold. Recall checks them first,
 * so this should stay at zero; it is measured because "should" is not evidence. The guardrail is 5%.
 */
export function staleRecallRate(runs: Run[], procedures: Procedure[], repoRoot: string): { recalls: number; stale: number; rate: number } {
  const byId = new Map(procedures.map((p) => [p.id, p]));
  const recalled = runs.filter((r) => r.recalledProcedureId && byId.has(r.recalledProcedureId));
  const stale = recalled.filter((r) => !checkPreconditions(byId.get(r.recalledProcedureId!)!, repoRoot).ok).length;
  return { recalls: recalled.length, stale, rate: recalled.length === 0 ? 0 : stale / recalled.length };
}

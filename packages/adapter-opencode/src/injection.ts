// Decides whether a stored memory is worth adding to a prompt.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { intentTokens, recallProcedure, type Procedure } from "@loopmind/core";
import type { ProcedureStore } from "@loopmind/procedure-store";

// Below this the task was already cheap. Controlled tests on tasks needing
// 3-5 calls showed no saving, only the cost of the added text.
const MIN_TOOL_CALLS_TO_SAVE = 6;

// Recalls to allow before judging whether a memory helps.
const TRIAL_RECALLS = 3;

export interface MemoryRequest {
  query: string;
  sessionId: string;
  directory: string;
  /** Procedures this session has already been given. */
  alreadyInjected: ReadonlySet<string>;
}

export function chooseMemory(store: ProcedureStore, request: MemoryRequest): Procedure | undefined {
  const { query, sessionId, directory, alreadyInjected } = request;
  const scope = { projectId: directory, repoRoot: directory };
  // A one-word prompt such as "continue" does not say which task is meant.
  if (intentTokens(query).size < 2) return undefined;

  const runs = store.listRuns(scope.projectId, scope.repoRoot);

  const skip = (procedure: Procedure): boolean => {
    const versions = new Set<string | undefined>();
    for (let p: Procedure | undefined = procedure; p; p = p.supersedes ? store.getById(p.supersedes) : undefined) {
      versions.add(p.id);
    }

    const sources = runs.filter((run) => versions.has(run.promotedProcedureId));
    const inConversation = [...versions].some((id) => id !== undefined && alreadyInjected.has(id));
    if (inConversation || sources.some((run) => run.sessionId === sessionId)) return true;

    const files = procedure.filesTouched;
    // A moved or deleted file means the recipe points at code that is no longer there.
    if (files.some((file) => !existsSync(resolve(directory, file)))) return true;

    // The most expensive source run is the one without help from memory.
    const originalCost = Math.max(0, ...sources.map((run) => run.toolCallCount));
    if (originalCost < MIN_TOOL_CALLS_TO_SAVE) return true;

    const recalls = runs.filter((run) => run.recalledProcedureId && versions.has(run.recalledProcedureId));
    const helped = recalls.filter((run) => run.verificationStatus !== "unverified" && run.toolCallCount < originalCost);
    return recalls.length >= TRIAL_RECALLS && helped.length * 2 < recalls.length;
  };

  return recallProcedure(store, { query, ...scope, skip });
}

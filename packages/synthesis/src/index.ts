// Segmentation, verification, pruning, and abstraction of traces into procedures.
import type { AgentEvent } from "@loopmind/event-protocol";
import type { Procedure } from "@loopmind/core";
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

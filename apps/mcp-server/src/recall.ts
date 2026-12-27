// Manual procedure recall: exact intent-hash match, then simple lexical fallback.
import { hashIntent, type Procedure } from "@loopmind/core";
import type { ProcedureStore } from "@loopmind/procedure-store";

export interface RecallQuery {
  query: string;
  projectId: string;
  repoRoot: string;
}

function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

function lexicalScore(query: Set<string>, candidate: Set<string>): number {
  if (query.size === 0 || candidate.size === 0) return 0;
  let overlap = 0;
  for (const token of query) {
    if (candidate.has(token)) overlap++;
  }
  return overlap / query.size;
}

const LEXICAL_THRESHOLD = 0.5;

/**
 * Exact intent-hash match first; if none, falls back to simple token
 * overlap against stored intents, scoped to the same project and repo.
 * Returns undefined below threshold rather than guessing — per the PRD,
 * silence is preferable to weak retrieval. No embeddings here; that is
 * Phase 2's retrieval engine.
 */
export function recallProcedure(store: ProcedureStore, request: RecallQuery): Procedure | undefined {
  const exact = store.findByIntentHash(hashIntent(request.query));
  const activeExact = exact.find((p) => p.lifecycleState !== "superseded" && p.lifecycleState !== "rejected");
  if (activeExact) return activeExact;

  const candidates = store
    .listByProject(request.projectId, request.repoRoot)
    .filter((p) => p.lifecycleState !== "superseded" && p.lifecycleState !== "rejected");

  const queryTokens = tokenize(request.query);
  let best: { procedure: Procedure; score: number } | undefined;
  for (const procedure of candidates) {
    const score = lexicalScore(queryTokens, tokenize(procedure.intent));
    if (score >= LEXICAL_THRESHOLD && (!best || score > best.score)) {
      best = { procedure, score };
    }
  }

  return best?.procedure;
}

// Shared domain types and utilities used across the engine.
import { createHash } from "node:crypto";

/** Stable hash of a normalized intent string, used for exact-match recall. Must stay identical wherever a Procedure's intentHash is computed or queried. */
export function hashIntent(intent: string): string {
  const normalized = intent.trim().toLowerCase().replace(/\s+/g, " ");
  return createHash("sha256").update(normalized).digest("hex");
}

export type ProcedureLifecycleState =
  | "candidate"
  | "verified"
  | "active"
  | "degraded"
  | "stale"
  | "superseded"
  | "rejected";

export type VerificationStatus = "verified" | "partially_verified" | "unverified";

export interface ProcedurePrecondition {
  kind: "path_exists" | "file_hash" | "command_exists" | "config_key_exists" | "dependency_present" | "repo_identity";
  value: string;
}

export interface ProcedureVerification {
  /** The command whose success was taken as verification evidence, e.g. "pnpm test auth". */
  command: string;
  /** Exit code observed for the verification command. */
  exitCode: number;
  /** Whether the verifier plausibly covers the files changed in this episode. */
  relevanceChecked: boolean;
}

export interface ProcedureSourceRef {
  traceFilePath: string;
  eventIds: string[];
}

export interface ProcedureTrust {
  confidence: number;
  verifiedReuseSuccesses: number;
  verifiedReuseFailures: number;
  manualPin: boolean;
  manualRejection: boolean;
}

export interface Procedure {
  id: string;
  /** Human-readable statement of what the procedure accomplishes. */
  intent: string;
  /** Stable hash of the normalized intent, used for exact-match recall. */
  intentHash: string;
  /** Project this procedure was synthesized from. */
  scope: {
    projectId: string;
    repoRoot: string;
  };
  parameters: string[];
  steps: string[];
  filesTouched: string[];
  dependenciesTouched: string[];
  verification: ProcedureVerification;
  preconditions: ProcedurePrecondition[];
  sourceTraceRefs: ProcedureSourceRef[];
  trust: ProcedureTrust;
  lifecycleState: ProcedureLifecycleState;
  version: number;
  /** Id of the procedure this one supersedes, if any. */
  supersedes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RunTokenUsage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * One synthesis pass over one task episode, recorded regardless of whether
 * it was promoted to a procedure — the dashboard's "Runs" history needs
 * every attempt, not just the successful ones.
 */
export interface Run {
  id: string;
  scope: {
    projectId: string;
    repoRoot: string;
  };
  sessionId: string;
  intent: string;
  verificationStatus: VerificationStatus;
  toolCallCount: number;
  eventCount: number;
  tokenUsage?: RunTokenUsage;
  /** Set if this episode's trace was promoted to a new procedure. */
  promotedProcedureId?: string;
  /** Set if a procedure was handed to the agent before this run, for comparison. */
  recalledProcedureId?: string;
  sourceTraceRef: ProcedureSourceRef;
  createdAt: string;
}

/**
 * The minimal subset of ProcedureStore's read API that recall needs.
 * Defined structurally here (rather than importing @loopmind/procedure-store)
 * to avoid a circular dependency — procedure-store already depends on core.
 * Any real ProcedureStore instance satisfies this.
 */
export interface RecallableStore {
  findByIntentHash(intentHash: string): Procedure[];
  listByProject(projectId: string, repoRoot: string): Procedure[];
}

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
 * Phase 2's retrieval engine. Shared by manual recall (apps/mcp-server)
 * and automatic recall-at-runtime (packages/adapter-opencode) so both
 * agree on what counts as "the same task."
 */
export function recallProcedure(store: RecallableStore, request: RecallQuery): Procedure | undefined {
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

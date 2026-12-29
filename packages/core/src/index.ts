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
  /** Rules a candidate out, so the next best match can be used instead. */
  skip?: (procedure: Procedure) => boolean;
}

// Words that say nothing about which task this is.
const STOPWORDS = new Set(
  (
    "a an and any are as at be been but by can could do does for from had has have how i if in into is it its just like " +
    "make me my need no not now of on or our please should so some that the their them then there these this to up us " +
    "was we were what when where which why will with would you your"
  ).split(" "),
);

/** Reduces a word to a rough stem, so "tokens" matches "token" and "dropping" matches "drop". */
function stem(word: string): string {
  if (word.length < 5) return word.replace(/([^s])s$/, "$1");
  const base = word.replace(/(ing|ed|es|s)$/, "");
  return base.replace(/([b-df-hj-km-np-rtv-z])\1$/, "$1").replace(/e$/, "");
}

/** The words that identify a task: lowercased, without stopwords, stemmed. */
export function intentTokens(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(words.filter((word) => word.length > 1 && !STOPWORDS.has(word)).map(stem));
}

const LEXICAL_THRESHOLD = 0.5;
const MIN_SHARED_TOKENS = 2;

/**
 * Exact intent-hash match first; if none, falls back to token overlap
 * against stored intents, scoped to the same project and repo. Words that
 * appear in many stored intents count for less. Returns undefined below
 * threshold rather than guessing — per the PRD, silence is preferable to
 * weak retrieval. No embeddings here; that is Phase 2's retrieval engine.
 * Shared by manual recall (apps/mcp-server) and automatic
 * recall-at-runtime (packages/adapter-opencode) so both agree on what
 * counts as "the same task."
 */
export function recallProcedure(store: RecallableStore, request: RecallQuery): Procedure | undefined {
  const usable = (p: Procedure) =>
    p.lifecycleState !== "superseded" && p.lifecycleState !== "rejected" && !request.skip?.(p);

  const exact = store.findByIntentHash(hashIntent(request.query)).find(usable);
  if (exact) return exact;

  const active = store
    .listByProject(request.projectId, request.repoRoot)
    .filter((p) => p.lifecycleState !== "superseded" && p.lifecycleState !== "rejected")
    .map((procedure) => ({ procedure, tokens: intentTokens(procedure.intent) }));
  const weight = (token: string) => {
    const containing = active.filter((candidate) => candidate.tokens.has(token)).length;
    return 1 + Math.log((active.length + 1) / (containing + 1));
  };

  const query = [...intentTokens(request.query)].map((token) => ({ token, weight: weight(token) }));
  const total = query.reduce((sum, entry) => sum + entry.weight, 0);
  let best: { procedure: Procedure; score: number } | undefined;
  for (const { procedure, tokens } of active) {
    const shared = query.filter((entry) => tokens.has(entry.token));
    if (shared.length < MIN_SHARED_TOKENS) continue;
    const score = shared.reduce((sum, entry) => sum + entry.weight, 0) / total;
    if (score >= LEXICAL_THRESHOLD && (!best || score > best.score) && usable(procedure)) {
      best = { procedure, score };
    }
  }

  return best?.procedure;
}

// About 150 tokens. The note stays in the conversation and is re-sent with every later request.
const MAX_NOTE_CHARS = 600;
const MAX_NOTE_INTENT_CHARS = 120;

/**
 * Renders a procedure as a short note for the agent: which files the last
 * run changed and which command proved it. Parts that do not fit are left
 * out whole, because half a command or path is worse than none.
 */
export function renderProcedureNote(procedure: Procedure): string {
  const root = procedure.scope.repoRoot;
  const shorten = (text: string) => text.replaceAll(`cd ${root} && `, "").replaceAll(`${root}/`, "");
  const intent = procedure.intent.replace(/\s+/g, " ");
  const title = intent.length > MAX_NOTE_INTENT_CHARS ? `${intent.slice(0, MAX_NOTE_INTENT_CHARS)}…` : intent;
  const footer = "This is background from an earlier session and may be outdated. Confirm it fits this task before using it.";

  const lines = [`Loopmind memory of a similar task that passed its check: "${title}"`];
  let room = MAX_NOTE_CHARS - lines[0]!.length - footer.length - 2;
  const addLine = (label: string, items: string[]) => {
    let line = "";
    for (const item of items) {
      const next = line === "" ? `${label}: ${item}` : `${line}, ${item}`;
      if (next.length + 1 <= room) line = next;
    }
    if (line === "") return;
    lines.push(line);
    room -= line.length + 1;
  };

  const check = shorten(procedure.verification.command);
  const commands = procedure.steps.map((step) => shorten(step.replace(/^Run `([\s\S]*)`\.$/, "$1")));
  addLine("Check that passed", [`\`${check}\``]);
  addLine("Files changed", procedure.filesTouched.map(shorten));
  addLine("Other commands run", commands.filter((command) => command !== check).map((command) => `\`${command}\``));
  return [...lines, footer].join("\n");
}

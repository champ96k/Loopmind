// Shared domain types and utilities used across the engine.
export { pipefailEnabled, withPipefail } from "./pipefail.js";
export { buildPreconditions, checkPreconditions, declaredDependencies, patternPrecondition, type PreconditionCheck } from "./preconditions.js";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { checkPreconditions } from "./preconditions.js";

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
  kind: "path_exists" | "file_hash" | "command_exists" | "config_key_exists" | "dependency_present" | "dependency_version" | "pattern_present" | "repo_identity";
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
  /** Files the episode only read (never edited) that the change depended on. Absent on older procedures. */
  filesRead?: string[];
  /** Small literal replacements the verified run made, so the same fix can be applied by analogy. Absent on older procedures. */
  changes?: Array<{ file: string; from: string; to: string }>;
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
  /** Files the task edited. Absent on runs stored before this was recorded. */
  filesTouched?: string[];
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

/** File names say what a task touched, so they count as part of a stored task's identity. */
function procedureTokens(procedure: Procedure): Set<string> {
  const names = procedure.filesTouched.map((file) => file.split("/").at(-1) ?? file).join(" ");
  return intentTokens(`${procedure.intent} ${names}`);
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
/** A stale, degraded, superseded or rejected memory is never handed to an agent. */
export function recallable(p: Procedure): boolean {
  return p.lifecycleState === "verified" || p.lifecycleState === "active" || p.lifecycleState === "candidate";
}

/**
 * Memories whose words overlap the query enough to be "the same task", best first. Words that appear in many
 * stored intents count for less. This is the precision gate for every retrieval path.
 */
export function lexicalMatches(procedures: Procedure[], query: string): Array<{ procedure: Procedure; score: number }> {
  const active = procedures.filter(recallable).map((procedure) => ({ procedure, tokens: procedureTokens(procedure) }));
  const weight = (token: string) => {
    const containing = active.filter((candidate) => candidate.tokens.has(token)).length;
    return 1 + Math.log((active.length + 1) / (containing + 1));
  };
  const words = [...intentTokens(query)].map((token) => ({ token, weight: weight(token) }));
  const total = words.reduce((sum, entry) => sum + entry.weight, 0);
  const matches: Array<{ procedure: Procedure; score: number }> = [];
  for (const { procedure, tokens } of active) {
    const shared = words.filter((entry) => tokens.has(entry.token));
    if (shared.length < MIN_SHARED_TOKENS) continue;
    const score = shared.reduce((sum, entry) => sum + entry.weight, 0) / total;
    if (score >= LEXICAL_THRESHOLD) matches.push({ procedure, score });
  }
  return matches.sort((x, y) => y.score - x.score);
}

/** The words that describe a stored memory, for search indexes. */
export function procedureText(procedure: Procedure): string {
  const names = procedure.filesTouched.map((file) => file.split("/").at(-1) ?? file).join(" ");
  return `${procedure.intent} ${names}`;
}

export function recallProcedure(store: RecallableStore, request: RecallQuery): Procedure | undefined {
  const usable = (p: Procedure) => recallable(p) && !request.skip?.(p);

  const exact = store.findByIntentHash(hashIntent(request.query)).find(usable);
  if (exact) return exact;

  return lexicalMatches(store.listByProject(request.projectId, request.repoRoot), request.query).find((m) => usable(m.procedure))?.procedure;
}

// About 120 tokens. The note stays in the conversation and is re-sent with every later request,
// so it carries only what lets the agent skip a search or read cycle.
const MAX_NOTE_CHARS = 480;
const MAX_NOTE_INTENT_CHARS = 100;
// A command longer than this is a one-off script, not something worth carrying in every note.
const MAX_COMMAND_CHARS = 140;
const SEARCH_COMMAND = /^(?:cd [^&]+&& )?(?:git grep|grep|egrep|rg|ag|find|fd)\s/;

/**
 * Renders a procedure as a short recipe for the agent, in the order the
 * work happens: search, read, edit, run, verify. Parts that do not fit are
 * left out whole, because half a command or path is worse than none.
 */
const MAX_SIBLINGS = 3;

/**
 * Other directories next to the edited file's directory that hold a file of the same name (`src/note/model.js`
 * beside `src/task/model.js`). A fix made for one entity is usually the fix for its siblings, and saying so
 * lets the agent apply the recipe to the entity it was actually asked about.
 */
export function sameLayoutDirs(repoRoot: string, file: string): string[] {
  const parent = dirname(file);
  const grand = dirname(parent);
  if (parent === "." || grand === parent) return [];
  try {
    return readdirSync(join(repoRoot, grand), { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== basename(parent) && existsSync(join(repoRoot, grand, d.name, basename(file))))
      .map((d) => (grand === "." ? d.name : join(grand, d.name)))
      .sort()
      .slice(0, MAX_SIBLINGS);
  } catch {
    return [];
  }
}

export const AGENTS_START = "<!-- loopmind:start -->";
export const AGENTS_END = "<!-- loopmind:end -->";
const MAX_AGENTS_ENTRIES = 6;
const MAX_AGENTS_CHARS = 1500;

/**
 * Rules learned from verified work, written for an instruction file the agent reads at the start of every
 * session. One entry per place in the code (the fix made for `src/task/model.js` and the one for
 * `src/note/model.js` are one rule, `src/*\/model.js`). A memory whose files are gone is left out.
 */
export function renderAgentsSection(procedures: Procedure[], repoRoot: string): string {
  const usable = procedures
    .filter((p) => (p.lifecycleState === "verified" || p.lifecycleState === "active") && p.scope.repoRoot === repoRoot)
    .filter((p) => p.filesTouched.length > 0 && checkPreconditions(p, repoRoot).ok)
    .sort((a, b) => b.trust.confidence - a.trust.confidence || b.updatedAt.localeCompare(a.updatedAt));

  const entries = new Map<string, string>();
  for (const p of usable) {
    const rel = (f: string) => (f.startsWith(`${repoRoot}/`) ? f.slice(repoRoot.length + 1) : f);
    const file = rel(p.filesTouched[0]!);
    const siblings = sameLayoutDirs(repoRoot, file);
    const own = basename(dirname(file));
    const place = siblings.length > 0 ? `${join(dirname(dirname(file)), "*", basename(file))} (${[own, ...siblings.map((d) => basename(d))].sort().join(", ")})` : file;
    const key = place;
    if (entries.has(key)) continue;
    // A rule describes a code pattern. If neither the old nor the new form is anywhere in those files any more,
    // the code was reworked and the rule would send the agent after something that is not there.
    const change0 = (p.changes ?? []).find((c) => rel(c.file) === file) ?? (p.changes ?? [])[0];
    if (change0 && ![file, ...siblings.map((d) => join(d, basename(file)))].some((f) => {
      try {
        const text = readFileSync(join(repoRoot, f), "utf8");
        return text.includes(change0.from) || text.includes(change0.to);
      } catch {
        return false;
      }
    })) continue;
    const change = (p.changes ?? []).find((c) => rel(c.file) === file) ?? (p.changes ?? [])[0];
    let check = p.verification.command.replaceAll(`cd ${repoRoot} && `, "");
    if (siblings.length > 0) check = check.replace(new RegExp(`(?<![A-Za-z0-9])${own}(?![A-Za-z0-9])`, "g"), "<name>");
    const intent = p.intent.replace(/\s+/g, " ").replace(/^[^A-Za-z0-9]+/, "");
    // "continue" or "yes proceed" says nothing about the task, so a rule titled that way would only be noise.
    if (intent.split(" ").length < 4) continue;
    const title = intent.length > 90 ? `${intent.slice(0, 90)}…` : intent;
    // A long literal is a pasted block, not a pattern an agent can apply to a sibling.
    const fix = change && change.from.length + change.to.length <= 160 ? ` Fix that worked: \`${change.from}\` -> \`${change.to}\`.` : "";
    // Keep the first command of a chain. The rest is usually output filtering that a rule should not repeat.
    check = check.split(/ \| |; | && /)[0]!.replace(/\s+2>&1$/, "");
    if (check.length < 3 || check.length > MAX_COMMAND_CHARS) continue;
    entries.set(key, `- ${place}: ${title}.${fix} Check: \`${check}\`${siblings.length > 0 ? " (<name> is the directory)" : ""}.`);
  }

  const lines: string[] = [];
  let size = 0;
  for (const line of [...entries.values()].slice(0, MAX_AGENTS_ENTRIES)) {
    if (size + line.length > MAX_AGENTS_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  if (lines.length === 0) return "";
  return [AGENTS_START, "## Learned in this project (Loopmind)", "Fixes that already passed a check here. Apply the same change to the place the task names.", ...lines, AGENTS_END].join("\n");
}

/** Puts the section into an instruction file, replacing an earlier one and leaving the rest as written. */
export function mergeAgentsFile(existing: string, section: string): string {
  const start = existing.indexOf(AGENTS_START);
  const end = existing.indexOf(AGENTS_END);
  if (start !== -1 && end > start) {
    const before = existing.slice(0, start).replace(/\s+$/, "");
    const after = existing.slice(end + AGENTS_END.length).replace(/^\s+/, "");
    return [before, section, after].filter((part) => part !== "").join("\n\n") + "\n";
  }
  if (section === "") return existing;
  return existing === "" ? `${section}\n` : `${existing.replace(/\s+$/, "")}\n\n${section}\n`;
}

export function renderProcedureNote(procedure: Procedure): string {
  const root = procedure.scope.repoRoot;
  const shorten = (text: string) => text.replaceAll(`cd ${root} && `, "").replaceAll(`${root}/`, "");
  const intent = procedure.intent.replace(/\s+/g, " ");
  const title = intent.length > MAX_NOTE_INTENT_CHARS ? `${intent.slice(0, MAX_NOTE_INTENT_CHARS)}…` : intent;
  const footer = "Earlier-session recipe; confirm it fits before using.";

  const lines = [`Loopmind: similar task passed before: "${title}"`];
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
  const commands = procedure.steps
    .map((step) => shorten(step.replace(/^Run `([\s\S]*)`\.$/, "$1")))
    .filter((command) => command !== check && command.length <= MAX_COMMAND_CHARS);
  const searches = commands.filter((command) => SEARCH_COMMAND.test(command));
  const others = commands.filter((command) => !SEARCH_COMMAND.test(command));
  const edited = procedure.filesTouched.map(shorten).map((file) => {
    const siblings = sameLayoutDirs(root, file);
    return siblings.length === 0 ? file : `${file} (same file in ${siblings.join(", ")}: edit the one the task names)`;
  });

  // The check always fits, so its room is set aside before the optional lines.
  const verifyLine = `Verify: \`${check}\``;
  room -= verifyLine.length + 1;
  addLine("Search", searches.slice(0, 2).map((command) => `\`${command}\``));
  addLine(
    "Fix pattern",
    (procedure.changes ?? []).slice(0, 2).map((c) => `${shorten(c.file)} \`${c.from}\` -> \`${c.to}\``),
  );
  addLine("Edit", edited);
  addLine("Run", others.map((command) => `\`${command}\``));
  return [...lines, verifyLine, footer].join("\n");
}

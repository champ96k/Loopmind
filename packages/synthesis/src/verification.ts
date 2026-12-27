// Classifies a task episode's verification strength from trace evidence.
import type { AgentEvent } from "@loopmind/event-protocol";
import type { VerificationStatus } from "@loopmind/core";
import type { TaskEpisode } from "./segmentation.js";

export interface VerificationEvidence {
  status: VerificationStatus;
  /** The strongest verification command found, if any. */
  command?: string;
  exitCode?: number;
  /** True only when the command text matched a recognized test/build/lint/typecheck pattern. */
  recognizedCommandKind: boolean;
  /** True when the command text plausibly targets a file the episode changed. Never invented. */
  relevanceChecked: boolean;
}

// \b fails to close after "verify"/"check"/"test" when the next character is
// "_" (e.g. "verify_widget.js"), since "_" counts as a word character to \b.
// (?=[^a-z]|$) accepts any non-letter (including "_") or end-of-string instead.
const VERIFICATION_COMMAND_PATTERN =
  /\b(test|verify|check|vitest|jest|mocha|pnpm run build|npm run build|yarn build|tsc|lint|eslint|typecheck|flutter analyze|flutter test|dart analyze|dart test)(?=[^a-z]|$)/i;

function extractCommandText(event: AgentEvent): string | undefined {
  const args = event.arguments;
  if (args && typeof args.command === "string") return args.command;
  return undefined;
}

/**
 * Classifies verification strength for one episode by scanning for
 * recognized verification commands and their outcomes:
 *
 * - verified: a recognized command ran, succeeded, and its text plausibly
 *   targets a file the episode changed.
 * - partially_verified: a recognized command ran and succeeded, but
 *   relevance to changed files could not be confirmed; or a recognized
 *   command ran with no confirmable outcome.
 * - unverified: no recognized verification evidence exists.
 *
 * Never infers a command's identity, relevance, or exit status from
 * absent data — each field is only set from evidence actually present
 * in the trace.
 */
export function classifyVerification(episode: TaskEpisode): VerificationEvidence {
  const changedFiles = filesTouchedBy(episode);
  let best: VerificationEvidence = { status: "unverified", recognizedCommandKind: false, relevanceChecked: false };

  for (let i = 0; i < episode.events.length; i++) {
    const event = episode.events[i];
    if (!event || (event.eventType !== "tool_call" && event.eventType !== "verification")) continue;

    const commandText = extractCommandText(event);
    if (commandText !== undefined && !VERIFICATION_COMMAND_PATTERN.test(commandText)) continue;
    if (commandText === undefined && event.eventType !== "verification") continue;

    const outcome = findOutcome(episode.events, i, event);
    const candidate = evidenceFor(commandText, outcome, changedFiles);
    if (rank(candidate.status) > rank(best.status)) best = candidate;
  }

  return best;
}

function evidenceFor(
  command: string | undefined,
  outcome: { succeeded: boolean; exitCode?: number } | undefined,
  changedFiles: string[],
): VerificationEvidence {
  const base: VerificationEvidence = {
    status: "unverified",
    recognizedCommandKind: true,
    relevanceChecked: false,
    ...(command !== undefined ? { command } : {}),
  };

  if (outcome === undefined) {
    return { ...base, status: "partially_verified" };
  }
  if (!outcome.succeeded) {
    return base;
  }

  const withExit = outcome.exitCode !== undefined ? { exitCode: outcome.exitCode } : {};
  const relevanceChecked =
    command !== undefined && changedFiles.length > 0 && commandTargetsAnyFile(command, changedFiles);

  return {
    ...base,
    ...withExit,
    status: relevanceChecked ? "verified" : "partially_verified",
    relevanceChecked,
  };
}

function rank(status: VerificationStatus): number {
  return status === "verified" ? 2 : status === "partially_verified" ? 1 : 0;
}

function findOutcome(
  events: AgentEvent[],
  fromIndex: number,
  callEvent: AgentEvent,
): { succeeded: boolean; exitCode?: number } | undefined {
  if (callEvent.eventType === "verification") {
    if (callEvent.resultStatus === undefined) return undefined;
    return {
      succeeded: callEvent.resultStatus === "success",
      ...(callEvent.exitCode !== undefined ? { exitCode: callEvent.exitCode } : {}),
    };
  }

  for (let j = fromIndex + 1; j < events.length; j++) {
    const candidate = events[j];
    if (!candidate) continue;
    if (candidate.eventType !== "tool_result") continue;
    if (candidate.toolName !== callEvent.toolName) continue;
    if (candidate.resultStatus === undefined && candidate.exitCode === undefined) return undefined;
    return {
      succeeded: candidate.resultStatus === "success" || candidate.exitCode === 0,
      ...(candidate.exitCode !== undefined ? { exitCode: candidate.exitCode } : {}),
    };
  }
  return undefined;
}

function filesTouchedBy(episode: TaskEpisode): string[] {
  const files = new Set<string>();
  for (const event of episode.events) {
    const file = event.payload.file;
    if (typeof file === "string") files.add(file);
  }
  return [...files];
}

function commandTargetsAnyFile(command: string, files: string[]): boolean {
  return files.some((file) => command.includes(file) || command.includes(basename(file)));
}

function basename(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

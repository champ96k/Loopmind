// Classifies a task episode's verification strength from trace evidence.
import type { AgentEvent } from "@loopmind/event-protocol";
import type { VerificationStatus } from "@loopmind/core";
import { analyzeCheckCommand } from "./check-command.js";
import { findResultIndex } from "./pairing.js";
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

function extractCommandText(event: AgentEvent): string | undefined {
  const args = event.arguments;
  if (args && typeof args.command === "string") return args.command;
  return undefined;
}

/**
 * Classifies verification strength for one episode by scanning for
 * recognized verification commands and their outcomes:
 *
 * - verified: a recognized command ran, its exit code 0 proves it passed,
 *   and its own text plausibly targets a file the episode changed.
 * - partially_verified: a recognized command ran and succeeded, but
 *   its exit code or relevance to changed files could not be confirmed; or a recognized
 *   command ran with no confirmable outcome.
 * - unverified: no recognized verification evidence exists, or the same
 *   command failed after an earlier pass.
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
    if (commandText !== undefined && !analyzeCheckCommand(commandText).runsCheck) continue;
    if (commandText === undefined && event.eventType !== "verification") continue;

    const outcome = findOutcome(episode.events, i, event);
    const candidate = evidenceFor(commandText, outcome, changedFiles);
    const passNowFails = outcome?.succeeded === false && commandText !== undefined && commandText === best.command;
    if (passNowFails || rank(candidate.status) > rank(best.status)) best = candidate;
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
  const provenChecks = command !== undefined ? analyzeCheckCommand(command).provenByExitZero : [];
  const relevanceChecked = provenChecks.some((check) => commandTargetsAnyFile(check, changedFiles));

  return {
    ...base,
    ...withExit,
    status: relevanceChecked && outcome.exitCode === 0 ? "verified" : "partially_verified",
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

  const resultIndex = findResultIndex(events, fromIndex);
  const result = resultIndex !== undefined ? events[resultIndex] : undefined;
  if (!result || (result.resultStatus === undefined && result.exitCode === undefined)) return undefined;
  return {
    succeeded: result.exitCode !== undefined ? result.exitCode === 0 : result.resultStatus === "success",
    ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
  };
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

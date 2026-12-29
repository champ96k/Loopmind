// Classifies a task episode's verification strength from trace evidence.
import type { AgentEvent } from "@loopmind/event-protocol";
import type { VerificationStatus } from "@loopmind/core";
import { analyzeCheckCommand } from "./check-command.js";
import { changedFiles, lastEditIndex } from "./edits.js";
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
  /** True when the command ran with pipefail, so a piped check's exit code covers the whole pipeline. */
  pipefail?: boolean;
}

function hasPipefail(event: AgentEvent): boolean {
  return event.arguments?.pipefail === true;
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
 * - verified: a recognized command ran after the episode's last edit, its
 *   exit code 0 proves it passed, and no other check run since that edit
 *   was left failing. The command need not name a changed file, since
 *   `pnpm test` never does; `relevanceChecked` records whether it did.
 * - partially_verified: a recognized command ran and succeeded, but its
 *   exit code could not be confirmed, or no edit came before it, or one
 *   came after it; or it ran with no confirmable outcome.
 * - unverified: no recognized verification evidence exists, or a check
 *   was left failing.
 *
 * Never infers a command's identity, relevance, or exit status from
 * absent data — each field is only set from evidence actually present
 * in the trace.
 */
export function classifyVerification(episode: TaskEpisode): VerificationEvidence {
  const files = changedFiles(episode.events);
  const lastEdit = lastEditIndex(episode.events);
  const failingSinceEdit = new Map<string, VerificationEvidence>();
  let best: VerificationEvidence = { status: "unverified", recognizedCommandKind: false, relevanceChecked: false };

  for (let i = 0; i < episode.events.length; i++) {
    const event = episode.events[i];
    if (!event || (event.eventType !== "tool_call" && event.eventType !== "verification")) continue;

    const commandText = extractCommandText(event);
    if (commandText !== undefined && !analyzeCheckCommand(commandText).runsCheck) continue;
    if (commandText === undefined && event.eventType !== "verification") continue;

    const outcome = findOutcome(episode.events, i, event);
    const candidate = evidenceFor(commandText, outcome, files, lastEdit !== -1 && i > lastEdit, hasPipefail(event));
    if (commandText !== undefined && outcome !== undefined && i > lastEdit) {
      if (outcome.succeeded) failingSinceEdit.delete(commandText);
      else failingSinceEdit.set(commandText, candidate);
    }
    const passNowFails = outcome?.succeeded === false && commandText !== undefined && commandText === best.command;
    if (passNowFails || rank(candidate) >= rank(best)) best = candidate;
  }

  const [stillFailing] = failingSinceEdit.values();
  return best.status === "verified" && stillFailing ? stillFailing : best;
}

function evidenceFor(
  command: string | undefined,
  outcome: { succeeded: boolean; exitCode?: number } | undefined,
  files: string[],
  followsLastEdit: boolean,
  pipefail = false,
): VerificationEvidence {
  const base: VerificationEvidence = {
    status: "unverified",
    recognizedCommandKind: true,
    relevanceChecked: false,
    ...(command !== undefined ? { command } : {}),
    ...(pipefail ? { pipefail } : {}),
  };

  if (outcome === undefined) {
    return { ...base, status: "partially_verified" };
  }
  if (!outcome.succeeded) {
    return base;
  }

  const withExit = outcome.exitCode !== undefined ? { exitCode: outcome.exitCode } : {};
  const provenChecks = command !== undefined ? analyzeCheckCommand(command, { pipefail }).provenByExitZero : [];
  const relevanceChecked = provenChecks.some((check) => commandTargetsAnyFile(check, files));

  return {
    ...base,
    ...withExit,
    status: followsLastEdit && provenChecks.length > 0 && outcome.exitCode === 0 ? "verified" : "partially_verified",
    relevanceChecked,
  };
}

/** Orders evidence by strength; among verified checks, one that names a changed file wins. */
function rank({ status, relevanceChecked }: VerificationEvidence): number {
  if (status === "verified") return relevanceChecked ? 3 : 2;
  return status === "partially_verified" ? 1 : 0;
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

function commandTargetsAnyFile(command: string, files: string[]): boolean {
  return files.some((file) => command.includes(file) || command.includes(basename(file)));
}

function basename(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

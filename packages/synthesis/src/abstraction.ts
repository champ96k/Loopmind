// Deterministic conversion of a pruned, verified episode into a Procedure.
import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@loopmind/event-protocol";
import { buildPreconditions, hashIntent, type Procedure } from "@loopmind/core";
import { analyzeCheckCommand, splitCommand } from "./check-command.js";
import { changedFiles, editChanges, readOnlyFiles } from "./edits.js";
import { episodePrompt, type TaskEpisode } from "./segmentation.js";
import type { VerificationEvidence } from "./verification.js";

/**
 * Builds steps and intent directly from trace structure, and an intent
 * line derived from the prompt text when present. Never fabricates a
 * path, command, or dependency that isn't literally present in the
 * episode's events.
 *
 * Steps are literal shell commands only — never a description of file
 * edits. Four cold-vs-warm comparisons showed that naming edited files
 * as steps (first as "read X, edit X" instructions, then as a single
 * "files that need changes" fact line) did not reduce tool calls: the
 * agent reads a file's current content before trusting it enough to
 * edit regardless of what a procedure says, so any edit-shaped step
 * added token cost without changing behavior. The files the episode
 * changed (not ones it only read) are kept on `filesTouched` instead.
 * Commands are the one thing genuinely safe and useful to replay
 * verbatim, since running a command doesn't depend on first-hand
 * knowledge of file content the way editing one does.
 */
export function abstractToProcedure(
  episode: TaskEpisode,
  verification: VerificationEvidence,
  scope: { projectId: string; repoRoot: string },
  traceFilePath: string,
): Procedure | null {
  if (verification.status !== "verified" || verification.command === undefined || verification.exitCode === undefined) {
    return null;
  }

  // A long command line often ends with the actual check; keep only that part.
  const provenCheck = analyzeCheckCommand(verification.command, { pipefail: verification.pipefail === true }).provenByExitZero[0];
  const command = verification.command.length > MAX_STEP_CHARS && provenCheck ? provenCheck : verification.command;

  const steps = buildSteps(episode.events, command);
  if (steps.length === 0) return null;

  const intent = buildIntent(episode);
  const filesTouched = changedFiles(episode.events);
  const dependenciesTouched = uniqueDependencies(episode.events);
  const changes = editChanges(episode.events);
  const now = new Date().toISOString();

  return {
    id: randomUUID(),
    intent,
    intentHash: hashIntent(intent),
    scope,
    parameters: [],
    steps,
    filesTouched,
    filesRead: readOnlyFiles(episode.events, filesTouched, command),
    changes,
    dependenciesTouched,
    verification: {
      command,
      exitCode: verification.exitCode,
      relevanceChecked: verification.relevanceChecked,
    },
    preconditions: buildPreconditions(filesTouched, changes, dependenciesTouched, scope.repoRoot),
    sourceTraceRefs: [{ traceFilePath, eventIds: episode.events.map((e) => e.eventId) }],
    trust: {
      confidence: verification.relevanceChecked ? 0.6 : 0.4,
      verifiedReuseSuccesses: 0,
      verifiedReuseFailures: 0,
      manualPin: false,
      manualRejection: false,
    },
    lifecycleState: "verified",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

// Commands that only look around. Replaying them teaches the agent nothing.
const LOOKING_PATTERN = /^(ls|find|cat|head|tail|wc|pwd|cd|echo|tree|stat|file|which|sed -n|git (status|log|diff|show|branch|remote))(\s|$)/;

// Longer commands are usually one-off scripts or pasted file contents.
const MAX_STEP_CHARS = 200;

/**
 * Collects the deduplicated shell commands worth repeating, in first-seen
 * order, ending with the verification command. File-edit tool calls
 * are never turned into steps — see the module comment above for why.
 */
function buildSteps(events: AgentEvent[], verificationCommand: string): string[] {
  const commands = new Set<string>();

  for (const event of events) {
    if (event.eventType !== "tool_call") continue;
    const command = event.arguments && typeof event.arguments.command === "string" ? event.arguments.command : undefined;
    if (command === undefined) continue;
    const onlyLooks = splitCommand(command).every((segment) => LOOKING_PATTERN.test(segment.text));
    if (!onlyLooks && command.length <= MAX_STEP_CHARS) commands.add(command);
  }
  commands.add(verificationCommand);

  return [...commands].map((command) => `Run \`${command}\`.`);
}

function buildIntent(episode: TaskEpisode): string {
  const prompt = episodePrompt(episode);
  if (prompt !== undefined) return prompt;

  const files = changedFiles(episode.events);
  if (files.length > 0) return `Reproduce the verified change touching ${files.join(", ")}.`;
  return "Reproduce the verified change captured in this trace.";
}

function uniqueDependencies(events: AgentEvent[]): string[] {
  const deps = new Set<string>();
  for (const event of events) {
    if (Array.isArray(event.payload.dependencies)) {
      for (const dep of event.payload.dependencies) {
        if (typeof dep === "string") deps.add(dep);
      }
    }
  }
  return [...deps];
}

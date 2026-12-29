// Deterministic conversion of a pruned, verified episode into a Procedure.
import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@loopmind/event-protocol";
import { hashIntent, type Procedure } from "@loopmind/core";
import type { TaskEpisode } from "./segmentation.js";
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
 * added token cost without changing behavior. The file list is still
 * available as context on `filesTouched`, just not replayed as a step.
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

  const steps = buildSteps(episode.events);
  if (steps.length === 0) return null;

  const intent = buildIntent(episode.events);
  const filesTouched = uniqueFiles(episode.events);
  const dependenciesTouched = uniqueDependencies(episode.events);
  const now = new Date().toISOString();

  return {
    id: randomUUID(),
    intent,
    intentHash: hashIntent(intent),
    scope,
    parameters: [],
    steps,
    filesTouched,
    dependenciesTouched,
    verification: {
      command: verification.command,
      exitCode: verification.exitCode,
      relevanceChecked: verification.relevanceChecked,
    },
    preconditions: filesTouched.map((file) => ({ kind: "path_exists" as const, value: file })),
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

/**
 * Collects the deduplicated shell commands run in the episode, in first-
 * seen order. File-edit tool calls are never turned into steps — see the
 * module comment above for why.
 */
function buildSteps(events: AgentEvent[]): string[] {
  const commands = new Set<string>();

  for (const event of events) {
    if (event.eventType !== "tool_call") continue;
    const command = event.arguments && typeof event.arguments.command === "string" ? event.arguments.command : undefined;
    if (command !== undefined) commands.add(command);
  }

  return [...commands].map((command) => `Run \`${command}\`.`);
}

function buildIntent(events: AgentEvent[]): string {
  const promptEvent = [...events].reverse().find((e) => e.eventType === "prompt");
  const promptText = promptEvent && typeof promptEvent.payload.text === "string" ? promptEvent.payload.text : undefined;
  if (promptText !== undefined) return promptText.trim();

  const files = uniqueFiles(events);
  if (files.length > 0) return `Reproduce the verified change touching ${files.join(", ")}.`;
  return "Reproduce the verified change captured in this trace.";
}

function uniqueFiles(events: AgentEvent[]): string[] {
  const files = new Set<string>();
  for (const event of events) {
    if (typeof event.payload.file === "string") files.add(event.payload.file);
  }
  return [...files];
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

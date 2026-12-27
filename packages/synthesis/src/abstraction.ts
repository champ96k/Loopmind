// Deterministic conversion of a pruned, verified episode into a Procedure.
import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@loopmind/event-protocol";
import { hashIntent, type Procedure } from "@loopmind/core";
import type { TaskEpisode } from "./segmentation.js";
import type { VerificationEvidence } from "./verification.js";

/**
 * Builds steps and intent directly from trace structure: one step per
 * distinct tool call in order, and an intent line derived from the
 * prompt text when present. Never fabricates a path, command, or
 * dependency that isn't literally present in the episode's events.
 */
export function abstractToProcedure(
  episode: TaskEpisode,
  verification: VerificationEvidence,
  scope: { projectId: string; repoRoot: string },
  traceFilePath: string,
): Procedure | null {
  if (verification.status !== "verified" || verification.command === undefined) return null;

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
      exitCode: verification.exitCode ?? 0,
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

function buildSteps(events: AgentEvent[]): string[] {
  const steps: string[] = [];
  for (const event of events) {
    if (event.eventType !== "tool_call") continue;
    const file = typeof event.payload.file === "string" ? event.payload.file : undefined;
    const command = event.arguments && typeof event.arguments.command === "string" ? event.arguments.command : undefined;
    if (command !== undefined) {
      steps.push(`Run \`${command}\`.`);
    } else if (file !== undefined) {
      steps.push(`Use ${event.toolName ?? "a tool"} on ${file}.`);
    } else {
      steps.push(`Use ${event.toolName ?? "a tool"}.`);
    }
  }
  return steps;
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

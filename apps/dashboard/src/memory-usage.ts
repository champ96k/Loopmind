// Computes honest, derived "why was this memory recalled" and "how much of
// it did the agent actually reuse" facts for the run detail pane. Never
// invents a reason or count beyond what the stored data actually shows.
import type { AgentEvent } from "@loopmind/event-protocol";
import { intentTokens, type Procedure } from "@loopmind/core";

function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

export interface RecallReason {
  sharedWords: string[];
}

/** Words the run's own intent shares with the recalled procedure's intent — the same signal recallProcedure's lexical match used to find it. */
export function whyThisMemory(runIntent: string, procedureIntent: string): RecallReason {
  const runTokens = tokenize(runIntent);
  const procedureTokens = intentTokens(procedureIntent);
  const shared = [...runTokens].filter((word) => [...intentTokens(word)].some((token) => procedureTokens.has(token)));
  return { sharedWords: shared };
}

export interface MemoryUsage {
  usedSteps: number;
  totalSteps: number;
}

/**
 * Counts how many of the recalled procedure's literal command steps show
 * up as an actual command run (tool_call with a matching command string)
 * in this run's own events — the only thing we can verify happened,
 * rather than assume because the procedure was injected into the prompt.
 */
export function countStepsUsed(procedure: Procedure, runEvents: AgentEvent[]): MemoryUsage {
  const runCommands = runEvents
    .filter((e) => e.eventType === "tool_call" && typeof e.arguments?.command === "string")
    .map((e) => e.arguments!.command as string);

  let usedSteps = 0;
  for (const step of procedure.steps) {
    const match = step.match(/^Run `(.+)`\.$/);
    const command = match?.[1];
    if (command && runCommands.some((c) => c === command)) usedSteps++;
  }

  return { usedSteps, totalSteps: procedure.steps.length };
}

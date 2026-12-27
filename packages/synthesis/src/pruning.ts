// Conservative removal of clearly irrelevant dead ends from a verified episode.
import type { AgentEvent } from "@loopmind/event-protocol";
import type { TaskEpisode } from "./segmentation.js";

/**
 * Removes only clearly irrelevant dead ends: a failed tool_call/tool_result
 * pair (the attempt did not succeed) whose target file, if any, is never
 * referenced again later in the episode. Everything else is preserved,
 * including successful actions on files that turn out unrelated to the
 * final verification — there is no reliable signal to prove irrelevance
 * for a successful action, so ambiguous cases are kept per the PRD's
 * "preserve ambiguous actions" rule.
 */
export function pruneDeadEnds(episode: TaskEpisode): TaskEpisode {
  const events = episode.events;
  const toDrop = new Set<number>();

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (!event || event.eventType !== "tool_call") continue;

    const resultIndex = findResultIndex(events, i, event);
    if (resultIndex === undefined) continue;

    const result = events[resultIndex];
    if (!result) continue;
    const failed = result.resultStatus === "error" || (result.exitCode !== undefined && result.exitCode !== 0);
    if (!failed) continue;

    const file = fileOf(event) ?? fileOf(result);
    if (file !== undefined && referencedAfter(events, resultIndex, file)) continue;

    toDrop.add(i);
    toDrop.add(resultIndex);
  }

  return { ...episode, events: events.filter((_, index) => !toDrop.has(index)) };
}

function findResultIndex(events: AgentEvent[], fromIndex: number, callEvent: AgentEvent): number | undefined {
  for (let j = fromIndex + 1; j < events.length; j++) {
    const candidate = events[j];
    if (candidate && candidate.eventType === "tool_result" && candidate.toolName === callEvent.toolName) return j;
  }
  return undefined;
}

function fileOf(event: AgentEvent): string | undefined {
  return typeof event.payload.file === "string" ? event.payload.file : undefined;
}

function referencedAfter(events: AgentEvent[], fromIndex: number, file: string): boolean {
  for (let j = fromIndex + 1; j < events.length; j++) {
    const event = events[j];
    if (event && fileOf(event) === file) return true;
  }
  return false;
}

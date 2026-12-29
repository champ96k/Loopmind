// Matches a tool_call event with its own tool_result.
import type { AgentEvent } from "@loopmind/event-protocol";

function callIdOf(event: AgentEvent): unknown {
  return (event.payload.properties as Record<string, unknown> | undefined)?.callID;
}

/**
 * Finds the result of the tool_call at `callIndex`. Uses the provider's call
 * ID when both events carry one, since parallel calls can finish out of
 * order; otherwise falls back to the next result from the same tool.
 */
export function findResultIndex(events: AgentEvent[], callIndex: number): number | undefined {
  const call = events[callIndex];
  if (!call) return undefined;
  const callId = callIdOf(call);
  for (let j = callIndex + 1; j < events.length; j++) {
    const candidate = events[j];
    if (candidate?.eventType !== "tool_result" || candidate.toolName !== call.toolName) continue;
    const resultId = callIdOf(candidate);
    if (callId !== undefined && resultId !== undefined && callId !== resultId) continue;
    return j;
  }
  return undefined;
}

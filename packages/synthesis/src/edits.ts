// Finds which tool calls changed a file, as opposed to only reading one.
import type { AgentEvent } from "@loopmind/event-protocol";
import { findResultIndex } from "./pairing.js";

const EDIT_TOOLS = new Set(["edit", "write", "patch"]);

function isSuccessfulEdit(events: AgentEvent[], index: number): boolean {
  const event = events[index];
  if (event?.eventType !== "tool_call" || !EDIT_TOOLS.has(event.toolName ?? "")) return false;
  const resultIndex = findResultIndex(events, index);
  return resultIndex === undefined || events[resultIndex]?.resultStatus !== "error";
}

/** Index of the last successful edit, or -1. Edits made by shell commands are not visible here. */
export function lastEditIndex(events: AgentEvent[]): number {
  for (let i = events.length - 1; i >= 0; i--) {
    if (isSuccessfulEdit(events, i)) return i;
  }
  return -1;
}

export function changedFiles(events: AgentEvent[]): string[] {
  const files = new Set<string>();
  events.forEach((event, index) => {
    if (typeof event.payload.file === "string" && isSuccessfulEdit(events, index)) files.add(event.payload.file);
  });
  return [...files];
}

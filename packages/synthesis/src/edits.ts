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

const MAX_READ_FILES = 5;
const MAX_CHANGES = 3;
const MAX_CHANGE_SIDE_CHARS = 80;

function dirOf(file: string): string {
  return file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
}

/**
 * Files the episode read but did not change, in first-read order, kept only
 * when they sit beside an edited file (the code the change depended on) and
 * are not the check script itself. Exploration elsewhere is noise a later
 * agent would only pay to read again.
 */
export function readOnlyFiles(events: AgentEvent[], changed: string[], checkCommand = ""): string[] {
  const dirs = new Set(changed.map(dirOf));
  const files = new Set<string>();
  for (const event of events) {
    if (event.eventType !== "tool_call" || event.toolName !== "read") continue;
    const file = event.payload.file;
    if (typeof file !== "string" || changed.includes(file) || !dirs.has(dirOf(file))) continue;
    if (checkCommand !== "" && checkCommand.includes(file.split("/").at(-1) ?? file)) continue;
    files.add(file);
  }
  return [...files].slice(0, MAX_READ_FILES);
}

export interface EditChange {
  file: string;
  from: string;
  to: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Small, literal replacements made by the episode's successful `edit` calls.
 * They show the shape of the fix (what was changed into what) so a later agent
 * can apply the same change by analogy. Large or multi-line edits are skipped:
 * they would cost more to carry than they save.
 */
export function editChanges(events: AgentEvent[]): EditChange[] {
  const changes: EditChange[] = [];
  events.forEach((event, index) => {
    if (changes.length >= MAX_CHANGES || !isSuccessfulEdit(events, index) || event.toolName !== "edit") return;
    const file = event.payload.file;
    const args = event.arguments;
    const from = args?.oldString ?? args?.old_string;
    const to = args?.newString ?? args?.new_string;
    if (typeof file !== "string" || typeof from !== "string" || typeof to !== "string") return;
    if (from.includes("\n") || to.includes("\n")) return;
    const [a, b] = [oneLine(from), oneLine(to)];
    if (a === "" || b === "" || a === b || a.length > MAX_CHANGE_SIDE_CHARS || b.length > MAX_CHANGE_SIDE_CHARS) return;
    changes.push({ file, from: a, to: b });
  });
  return changes;
}

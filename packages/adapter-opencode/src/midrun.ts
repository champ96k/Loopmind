// Mid-run injection: give the agent a memory only if it is still exploring after a few calls.

export { injectionMode, MIDRUN_AFTER_CALLS } from "@loopmind/capture";

interface Result {
  output?: unknown;
  content?: unknown;
  metadata?: unknown;
}

/** Returns the tool result with the note appended to whatever text the agent will read. */
export function withNote<T extends Result>(result: T, note: string): T {
  const text = `\n\n${note}`;
  if (typeof result.content === "string") return { ...result, content: result.content + text };
  if (Array.isArray(result.content)) return { ...result, content: [...result.content, { type: "text", text: note }] };
  if (typeof result.output === "string") return { ...result, output: result.output + text };
  return { ...result, content: note };
}

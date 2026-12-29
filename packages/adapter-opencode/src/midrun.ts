// Mid-run injection: give the agent a memory only if it is still exploring after a few calls.

/**
 * `midrun` (default): the note is appended to the output of the third tool call, and only if no edit has
 *   happened yet, so a task that finds its place quickly never pays for it. In 40 controlled pairs it
 *   used less context than no memory in 18, and less than `prompt` on both task shapes.
 * `prompt`: the note is prepended to the user's prompt, so every matched task pays for it.
 * `off`: recall never injects (used for control runs).
 */
export function injectionMode(env: NodeJS.ProcessEnv = process.env): "prompt" | "midrun" | "off" {
  const mode = env.LOOPMIND_INJECT;
  return mode === "prompt" || mode === "off" ? mode : "midrun";
}

/** The Nth call after which a still-exploring agent gets the note. */
export const MIDRUN_AFTER_CALLS = 3;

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

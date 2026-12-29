// Decides when a conversation has grown enough that summarizing it saves tokens.

// OpenCode compacts by itself only when the model's window is nearly full.
// Until then every request re-sends the whole conversation.
const MAX_CONTEXT_TOKENS = 50_000;

// Below this growth there is little to remove: a fresh or just-compacted
// session can start large because of its system prompt and kept messages.
const MIN_GROWTH_TOKENS = 30_000;

interface Message {
  type: string;
  tokens?: { input: number; cache: { read: number; write: number } };
}

/** `messages` is the session's current context: everything since its last compaction. */
export function shouldCompact(messages: readonly Message[]): boolean {
  const sizes = messages.flatMap(({ type, tokens }) =>
    type === "assistant" && tokens ? [tokens.input + tokens.cache.read + tokens.cache.write] : [],
  );
  const first = sizes[0];
  const last = sizes.at(-1);
  if (first === undefined || last === undefined) return false;
  return last > MAX_CONTEXT_TOKENS && last - first > MIN_GROWTH_TOKENS;
}

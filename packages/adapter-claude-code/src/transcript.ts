// Token usage of a Claude Code session, read from its transcript file.
import { readFile } from "node:fs/promises";
import type { TokenUsage } from "@loopmind/event-protocol";

/**
 * Total usage so far in the session. The transcript repeats a message once per content block while it streams, so
 * each message id counts once (its last, most complete usage record). Matches the shape OpenCode reports, so
 * `input + cacheRead + cacheWrite` is the context sent in both.
 */
export async function sessionUsage(transcriptPath: string): Promise<TokenUsage | undefined> {
  let text: string;
  try {
    text = await readFile(transcriptPath, "utf8");
  } catch {
    return undefined;
  }
  const byMessage = new Map<string, Record<string, number>>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(line) as { type?: string; message?: { id?: string; usage?: Record<string, number> } };
      const id = entry.message?.id;
      if (entry.type === "assistant" && id && entry.message?.usage) byMessage.set(id, entry.message.usage);
    } catch {
      // A partial last line while the file is being written.
    }
  }
  if (byMessage.size === 0) return undefined;
  const total: TokenUsage = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
  for (const usage of byMessage.values()) {
    total.input += usage.input_tokens ?? 0;
    total.output += usage.output_tokens ?? 0;
    total.cacheRead += usage.cache_read_input_tokens ?? 0;
    total.cacheWrite += usage.cache_creation_input_tokens ?? 0;
  }
  return total;
}

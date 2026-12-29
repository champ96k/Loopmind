// How Codex talks to hooks. Its events match Claude Code's, plus a per-request event that carries token usage.
import { runAgentHook, type CanonicalEvent, type HookDialect } from "@loopmind/agent-hooks";
import type { TokenUsage } from "@loopmind/event-protocol";
import { CodexAdapter } from "./index.js";

const EVENTS: Record<string, CanonicalEvent> = {
  SessionStart: "SessionStart", UserPromptSubmit: "UserPromptSubmit", PreToolUse: "PreToolUse", PostToolUse: "PostToolUse",
  PostModelRequest: "ModelUsage", Stop: "Stop", SessionEnd: "SessionEnd",
};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const num = (...values: unknown[]) => values.find((v): v is number => typeof v === "number") ?? 0;

/** Token counts of one model request. Field names are not documented, so the common spellings are all accepted. */
export function usageOf(payload: Record<string, unknown>): TokenUsage | undefined {
  // Every attempt reports, retries included; only a completed one is a request the session paid for.
  if (typeof payload.status === "string" && payload.status !== "completed") return undefined;
  const u = payload.token_usage;
  if (typeof u !== "object" || u === null) return undefined;
  const r = u as Record<string, unknown>;
  const cacheRead = num(r.cached_input_tokens, r.cache_read_input_tokens, r.cacheRead, r.cached_tokens);
  // OpenAI counts cached tokens inside input_tokens; Loopmind's context-sent adds them back, so take them out here.
  const input = Math.max(0, num(r.input_tokens, r.input, r.prompt_tokens) - cacheRead);
  return {
    input,
    output: num(r.output_tokens, r.output, r.completion_tokens),
    reasoning: num(r.reasoning_output_tokens, r.reasoning_tokens, r.reasoning),
    cacheRead,
    cacheWrite: num(r.cache_creation_input_tokens, r.cacheWrite),
  };
}

export const codexDialect: HookDialect = {
  agent: "codex",
  adapter: () => new CodexAdapter(),
  canonicalEvent: (name) => EVENTS[name],
  sessionId: (p) => text(p.session_id),
  directory: (p) => (typeof p.cwd === "string" ? p.cwd : process.cwd()),
  prompt: (p) => text(p.prompt),
  toolName: (p) => text(p.tool_name),
  isEditTool: (tool) => tool === "apply_patch",
  usageDelta: usageOf,
  contextOutput: (event, additionalContext) =>
    event === "UserPromptSubmit" || event === "PostToolUse" ? JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext } }) : undefined,
};

export const runHook = (event: string, stdin: string, env: NodeJS.ProcessEnv = process.env) => runAgentHook(codexDialect, event, stdin, env);

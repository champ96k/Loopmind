// How Claude Code talks to hooks: its event and field names, and how it takes extra context back.
import { runAgentHook, type CanonicalEvent, type HookDialect } from "@loopmind/agent-hooks";
import { ClaudeCodeAdapter } from "./index.js";
import { sessionUsage } from "./transcript.js";

const EVENTS: Record<string, CanonicalEvent> = {
  SessionStart: "SessionStart", UserPromptSubmit: "UserPromptSubmit", PreToolUse: "PreToolUse", PostToolUse: "PostToolUse",
  PostToolUseFailure: "PostToolUseFailure", Stop: "Stop", SessionEnd: "SessionEnd",
};
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const text = (value: unknown) => (typeof value === "string" ? value : "");

export const claudeDialect: HookDialect = {
  agent: "claude",
  adapter: () => new ClaudeCodeAdapter(),
  canonicalEvent: (name) => EVENTS[name],
  sessionId: (p) => text(p.session_id),
  directory: (p, env) => env.CLAUDE_PROJECT_DIR ?? (typeof p.cwd === "string" ? p.cwd : process.cwd()),
  prompt: (p) => text(p.prompt),
  toolName: (p) => text(p.tool_name),
  isEditTool: (tool) => EDIT_TOOLS.has(tool),
  transcriptUsage: async (p) => (typeof p.transcript_path === "string" ? sessionUsage(p.transcript_path) : undefined),
  contextOutput: (event, additionalContext) =>
    event === "UserPromptSubmit" || event === "PostToolUse" ? JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext } }) : undefined,
};

export const runHook = (event: string, stdin: string, env: NodeJS.ProcessEnv = process.env) => runAgentHook(claudeDialect, event, stdin, env);

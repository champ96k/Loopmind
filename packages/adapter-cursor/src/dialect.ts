// How Cursor talks to hooks: camelCase events, `conversation_id`, and context returned through `additional_context`.
import { runAgentHook, type CanonicalEvent, type HookDialect } from "@loopmind/agent-hooks";
import { CursorAdapter } from "./index.js";

const EVENTS: Record<string, CanonicalEvent> = {
  sessionStart: "SessionStart", beforeSubmitPrompt: "UserPromptSubmit", postToolUse: "PostToolUse",
  postToolUseFailure: "PostToolUseFailure", stop: "Stop", sessionEnd: "SessionEnd",
};
const text = (value: unknown) => (typeof value === "string" ? value : "");

export const cursorDialect: HookDialect = {
  agent: "cursor",
  adapter: () => new CursorAdapter(),
  canonicalEvent: (name) => EVENTS[name],
  sessionId: (p) => text(p.conversation_id) || text(p.session_id),
  directory: (p) => (Array.isArray(p.workspace_roots) && typeof p.workspace_roots[0] === "string" ? p.workspace_roots[0] : process.cwd()),
  prompt: (p) => text(p.prompt),
  toolName: (p) => text(p.tool_name),
  isEditTool: (tool) => tool === "Write" || tool === "Delete",
  // Cursor can only take context after a tool result; a prompt hook that errors or prints the wrong shape blocks the prompt.
  contextOutput: (event, additional_context) => (event === "PostToolUse" ? JSON.stringify({ additional_context }) : undefined),
  defaultOutput: (event) => (event === "UserPromptSubmit" ? JSON.stringify({ continue: true }) : ""),
  recordsCallAtResult: true,
};

export const runHook = (event: string, stdin: string, env: NodeJS.ProcessEnv = process.env) => runAgentHook(cursorDialect, event, stdin, env);

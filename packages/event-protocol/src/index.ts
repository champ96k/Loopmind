// Versioned AgentEvent schema and capture policy version.

export const CAPTURE_POLICY_VERSION = 1;

export const AGENT_EVENT_SCHEMA_VERSION = 1;

export type AgentProvider = "claude" | "cursor" | "codex" | "opencode" | "unknown";

export type AgentEventType =
  | "session_start"
  | "prompt"
  | "tool_call"
  | "tool_result"
  | "session_end"
  | "verification";

export interface AgentEvent {
  schemaVersion: number;
  eventId: string;
  provider: AgentProvider;
  providerVersion?: string;
  sessionId: string;
  projectId: string;
  repoRoot: string;
  eventType: AgentEventType;
  timestamp: string;
  toolName?: string;
  arguments?: Record<string, unknown>;
  resultStatus?: "success" | "error" | "unknown";
  exitCode?: number;
  durationMs?: number;
  payload: Record<string, unknown>;
  capturePolicyVersion: number;
}

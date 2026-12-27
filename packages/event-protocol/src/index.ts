// Versioned AgentEvent schema and capture policy version.

export const CAPTURE_POLICY_VERSION = 1;

export const AGENT_EVENT_SCHEMA_VERSION = 3;

export type AgentProvider = "claude" | "cursor" | "codex" | "opencode" | "unknown";

export type AgentEventType =
  | "session_start"
  | "prompt"
  | "tool_call"
  | "tool_result"
  | "session_end"
  | "verification"
  /** Session finished a round of model work; the point where cumulative token usage has settled. */
  | "session_checkpoint"
  /** A stored procedure was automatically recalled and injected into the prompt. payload.procedureId identifies it. */
  | "recall";

/** Cumulative token usage for a session, as reported by the provider. */
export interface TokenUsage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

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
  /** Cumulative session token usage, reported on session_checkpoint when the provider exposes it. */
  tokenUsage?: TokenUsage;
  payload: Record<string, unknown>;
  capturePolicyVersion: number;
}

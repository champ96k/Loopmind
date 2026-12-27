// Shared domain types and utilities used across the engine.
import { createHash } from "node:crypto";

/** Stable hash of a normalized intent string, used for exact-match recall. Must stay identical wherever a Procedure's intentHash is computed or queried. */
export function hashIntent(intent: string): string {
  const normalized = intent.trim().toLowerCase().replace(/\s+/g, " ");
  return createHash("sha256").update(normalized).digest("hex");
}

export type ProcedureLifecycleState =
  | "candidate"
  | "verified"
  | "active"
  | "degraded"
  | "stale"
  | "superseded"
  | "rejected";

export type VerificationStatus = "verified" | "partially_verified" | "unverified";

export interface ProcedurePrecondition {
  kind: "path_exists" | "file_hash" | "command_exists" | "config_key_exists" | "dependency_present" | "repo_identity";
  value: string;
}

export interface ProcedureVerification {
  /** The command whose success was taken as verification evidence, e.g. "pnpm test auth". */
  command: string;
  /** Exit code observed for the verification command. */
  exitCode: number;
  /** Whether the verifier plausibly covers the files changed in this episode. */
  relevanceChecked: boolean;
}

export interface ProcedureSourceRef {
  traceFilePath: string;
  eventIds: string[];
}

export interface ProcedureTrust {
  confidence: number;
  verifiedReuseSuccesses: number;
  verifiedReuseFailures: number;
  manualPin: boolean;
  manualRejection: boolean;
}

export interface Procedure {
  id: string;
  /** Human-readable statement of what the procedure accomplishes. */
  intent: string;
  /** Stable hash of the normalized intent, used for exact-match recall. */
  intentHash: string;
  /** Project this procedure was synthesized from. */
  scope: {
    projectId: string;
    repoRoot: string;
  };
  parameters: string[];
  steps: string[];
  filesTouched: string[];
  dependenciesTouched: string[];
  verification: ProcedureVerification;
  preconditions: ProcedurePrecondition[];
  sourceTraceRefs: ProcedureSourceRef[];
  trust: ProcedureTrust;
  lifecycleState: ProcedureLifecycleState;
  version: number;
  /** Id of the procedure this one supersedes, if any. */
  supersedes?: string;
  createdAt: string;
  updatedAt: string;
}

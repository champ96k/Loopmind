// Frozen evaluation tasks for the Phase 1 harness. Each verifier is a
// repo-relative shell command that must exit 0 for the task to count as
// passed. Tasks are derived from this repo's real code, not invented
// scenarios, per the PRD's rule against fabricated benchmark data.
//
// This is intentionally a small seed set (3 tasks), not the PRD's target
// of 30. Growing it requires real recurring task patterns observed in
// daily use, which do not exist yet — see PROGRESS.md Phase 0 notes.
export interface BenchmarkTask {
  id: string;
  description: string;
  /** Repo-relative shell command. Must exit 0 for the task to pass. Never edited once frozen. */
  verifierCommand: string;
}

export const FROZEN_TASKS: BenchmarkTask[] = [
  {
    id: "typecheck-workspace",
    description: "The whole workspace must typecheck cleanly after any change to packages/* or apps/*.",
    verifierCommand: "pnpm typecheck",
  },
  {
    id: "synthesis-unit-tests",
    description: "Segmentation, verification classification, pruning, and abstraction must pass their unit tests.",
    verifierCommand: "pnpm vitest run packages/synthesis --root .",
  },
  {
    id: "procedure-store-round-trip",
    description: "The procedure store must round-trip an inserted procedure through getById and support supersession.",
    verifierCommand: "pnpm vitest run packages/procedure-store --root .",
  },
];

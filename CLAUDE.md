# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

Loopmind is in **Phase 0** (capture and real-world trace study) per `PROGRESS.md`. The monorepo skeleton,
package layout, dependency graph, and tsconfig project references are fully wired, but every package's
`src/index.ts` is currently a one-line stub (`export {};`). When implementing a package, you are filling in
real logic for the first time — don't assume existing behavior to preserve; check `PROGRESS.md` for the
current phase and open blockers before starting non-trivial work.

The authoritative specs are `docs/PRD.md` (product requirements, v1.0) and `roadmap.md` (phased engineering
plan, v1.0). Read the relevant section there before implementing a component — this file summarizes
architecture, not product decisions. `PROGRESS.md` is the living tracker (current focus, scoreboard, phase
gates, decision log) — update it as work completes rather than treating it as static.

## Commands

This is a pnpm workspace (`pnpm-workspace.yaml`: `apps/*`, `packages/*`) using TypeScript project references.

```bash
pnpm build           # tsc -b from the root — builds all packages per tsconfig.json references
pnpm typecheck        # tsc -b --force — force full rebuild/typecheck of the whole graph
pnpm clean            # tsc -b --clean
pnpm lint             # eslint .
pnpm format           # prettier --write .
pnpm format:check     # prettier --check .
pnpm test             # vitest run (repo-wide)
```

Per-package scripts (run from a package/app directory, e.g. `packages/core`):

```bash
pnpm build            # tsc -b (that project only)
pnpm typecheck        # tsc -p . --noEmit
pnpm clean            # rm -rf dist
```

To run a single test file, use vitest directly: `pnpm vitest run path/to/file.test.ts`. There is no
per-package test script defined yet (`vitest.config.ts` at the root has `passWithNoTests: true`, so an
empty package is not a failure).

TypeScript project references mean build order matters: a package must be built before its dependents can
typecheck against its emitted `.d.ts`. `tsc -b` (the root `build`/`typecheck` scripts) handles ordering
automatically — prefer it over invoking `tsc` inside a single package when touching anything with
dependents.

## Architecture

Loopmind is procedural memory infrastructure for AI coding agents: it captures how agents complete
engineering tasks, synthesizes compact verified "procedures" from successful traces, and retrieves them in
later sessions. Full rationale is in `docs/PRD.md`; the condensed architectural rule is:

**Hot path vs. background path is the fundamental split.** Event capture (the hook invoked on every
tool call) must stay minimal — normalize, allow-list, append to local JSONL, exit. No model calls, network
requests, embeddings, or expensive DB queries belong there (target <5ms, hard guardrail <20ms). All
synthesis, embedding generation, and heavy processing happens asynchronously in the daemon. Recall (prompt
injection or explicit MCP call) uses only exact/lexical/vector matching + rank fusion — no LLM call on the
recall hot path (target p95 <60ms, guardrail <150ms). If recall is slow, unavailable, or low-confidence, it
must return nothing and let the agent proceed normally — **Loopmind fails open**.

### Components (apps/)

- **`apps/cli`** (`@loopmind/cli`) — user-facing CLI: init, install/uninstall adapters, start/stop daemon,
  pause/resume capture, list/inspect/search/pin/reject/export procedures, diagnostics. Depends on `core`,
  `procedure-store`, `policy`, `observability`, `adapter-sdk`.
- **`apps/daemon`** (`@loopmind/daemon`) — background process owning synthesis, embeddings, retrieval, and
  storage writes. The single writer to the procedure store; CLI and MCP server talk to it over local IPC
  rather than writing directly. Depends on `core`, `trace-store`, `procedure-store`, `synthesis`,
  `retrieval`, `embeddings`, `policy`, `observability`.
- **`apps/mcp-server`** (`@loopmind/mcp-server`) — exposes explicit procedure recall/inspection to agents
  via MCP. Never mutates the store directly — goes through the daemon. Depends on `core`, `procedure-store`,
  `retrieval`.

### Core packages (packages/)

Dependency layering (lower listed items have fewer internal deps):

- **`event-protocol`** — versioned `AgentEvent` schema and capture-policy version. No internal deps; this is
  the foundation type contract everything else normalizes toward.
- **`core`** — shared domain types/utilities used across the engine. Depends on `event-protocol`.
- **`adapter-sdk`** — the `AgentAdapter` interface, capability model (`AdapterCapabilities`,
  `AdapterHealth`), and contract-test helpers. Depends on `event-protocol`.
- **`adapter-claude-code`, `adapter-codex`, `adapter-cursor`, `adapter-opencode`** — per-provider adapters
  implementing `AgentAdapter`. Each depends on `adapter-sdk` + `event-protocol` only — provider-specific
  logic must never leak into `core`, `synthesis`, or `retrieval`. Adapters declare capabilities honestly
  (don't claim `promptCapture`/`toolResultCapture`/etc. unless actually implemented and tested for that
  provider/version).
- **`trace-store`** — append-only JSONL trace persistence. Depends on `event-protocol`.
- **`procedure-store`** — the versioned procedure database (SQLite-backed per the PRD). Depends on `core`.
- **`synthesis`** — turns verified traces into procedures: segmentation, verification-eligibility
  classification, conservative pruning, abstraction. Depends on `core`, `trace-store`, `procedure-store`.
- **`embeddings`** — local embedding generation (resident ONNX model per PRD, no network calls). Depends on
  `core`.
- **`retrieval`** — exact + lexical (FTS5) + vector matching fused via Reciprocal Rank Fusion, plus
  precondition/trust filtering. Depends on `core`, `procedure-store`.
- **`policy`** — project capture policy (allow/deny lists, secret redaction, opt-in sharing rules). Depends
  on `core`.
- **`observability`** — recall explanations, trust/outcome metrics, diagnostics surfaces. Depends on `core`.

When adding a new package, wire it into both `pnpm-workspace.yaml` (automatic via the `packages/*`/`apps/*`
glob) and `tsconfig.json`'s `references` array, and add a matching `tsconfig.json` extending
`tsconfig.base.json` with a `references` entry for each workspace dependency — `tsc -b` uses these to order
builds.

### Design invariants worth preserving when implementing

- **Provider-agnostic core.** `core`, `synthesis`, `retrieval`, `procedure-store` must contain zero
  provider-specific branching. All provider differences are resolved in the adapter layer before an event
  reaches `core`.
- **Procedures are versioned, never edited in place.** A changed procedure becomes a new version with a
  `supersedes` relationship to the old one; old versions stay auditable.
- **Verification gates promotion.** Only traces with adequate test/build/lint/typecheck evidence tied to the
  actual change are eligible for automatic procedure storage (see PRD §11.2 for the verified / partially
  verified / unverified classification).
- **Silence over guessing.** Below-threshold or precondition-failing procedures must not be injected — return
  nothing rather than a low-confidence match.
- **No raw transcript upload, ever**, and no environment-variable capture by default — see PRD §10 for the
  full privacy/data-boundary model before touching capture or sync code.

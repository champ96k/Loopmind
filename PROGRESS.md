# Loopmind — Progress
 
> Living tracker. Update as you build. Companion to Loopmind PRD v1.0 and Roadmap v1.0.
 
**Current phase:** Phase 0 — Capture and real-world trace study
**Status:** Not started
**Last updated:** 2026-12-27
 
---
 
## Current focus
 
Max three items. If there are more than three, you are not focused.
 
- [ ] Create the TypeScript monorepo
- [ ] Define the versioned `AgentEvent` schema
- [ ] Decide which agent is the first adapter (must be the one used daily)
 
---
 
## Scoreboard
 
The only numbers that decide whether a phase is done. Blank means not measured. **Never tick a phase gate on a blank row.**
 
| Metric | Target | Guardrail | Measured | Date | Notes |
| --- | --- | --- | --- | --- | --- |
| Token reduction, high-exploration repeat tasks | 70–80% | — | | | |
| Token reduction, full benchmark set | 45–55% | — | | | |
| Pass rate vs no-memory baseline | equal or better | never below | | | gate, not a metric |
| Turns per completed task | −30% | — | | | |
| Recall latency p95 | < 60 ms | < 150 ms | | | warm, model resident |
| Recall latency p99 | — | < 150 ms | | | |
| Hook overhead p95 (warm) | < 5 ms | < 20 ms | | | |
| Hook overhead p95 (cold) | < 5 ms | < 20 ms | | | measure separately |
| Procedure size, median | < 300 tok | < 500 tok | | | define what counts |
| Stale-procedure recall rate | < 2% | < 5% | | | |
| Break-even repeat visits | — | — | | | synthesis cost / per-visit saving |
| Install to first trace | < 60 s | — | | | |
 
**Note on the headline goal:** the PRD's full-set 70–80% is not reachable with a 50/30/20 task mix — the weighted ceiling is around 55%. The two-row split above is the corrected version. Update the PRD to match before Phase 2 measurement.
 
---
 
## Phase gates
 
Tick an exit criterion only when evidence exists. A criterion with no number behind it is not met.
 
### Phase 0 — Capture and trace study
 
Revised estimate: 3–4 weeks of evenings, not one weekend. Then one week of daily use.
 
**Deliverables**
- [ ] CLI skeleton: `init`, `install`, `status`, `pause`, `resume`, `uninstall`
- [ ] First adapter (detection, normalization, idempotent install, clean uninstall, health check)
- [ ] Universal event schema, versioned
- [ ] Append-only JSONL recorder (size limits, partial-write handling, dedupe)
- [ ] Trace viewer
- [ ] Project capture policy + secret redaction
- [ ] Basic diagnostics
 
**Exit criteria**
- [ ] Capture runs a week without interrupting the agent
- [ ] Three most common repeated-exploration patterns identified and written down below
- [ ] Traces distinguish exploration, execution, failure and verification
- [ ] Privacy filters verified against a deliberate secret-in-repo test
- [ ] Hook overhead measured, cold and warm separately
 
**The three patterns (fill this in — it is the real output of Phase 0):**
1.
2.
3.
 
> Do not start Phase 1 until real traces have been read.
 
### Phase 1 — Synthesis and manual recall
 
**Deliverables**
- [ ] Task segmentation
- [ ] Verification classifier (verified / partially verified / unverified)
- [ ] **Verifier-relevance check** — does the passing test actually cover the change?
- [ ] Conservative pruning
- [ ] Procedure abstraction (no invented paths, commands or deps)
- [ ] SQLite store + migrations
- [ ] Procedure inspection CLI
- [ ] Manual MCP recall (`loopmind_recall`)
- [ ] **Evaluation harness: 30 tasks, frozen, each with an untouchable verifier**
 
**Exit criteria**
- [ ] Procedures are traceable to their evidence
- [ ] Median procedure under 300 tokens
- [ ] Manual recall measurably reduces turns or tool calls
- [ ] Pass rate does not regress
- [ ] Synthesis cost and break-even repeat count reported
- [ ] Can explain why any given procedure was created
 
> If manual recall does not help, fix the abstraction before building injection.
 
### Phase 2 — Automatic retrieval and injection
 
**Deliverables**
- [ ] Exact + FTS5 + local vector retrieval, fused with RRF
- [ ] Resident ONNX embedding model, with lexical fallback
- [ ] Cheap ranking signals
- [ ] Automatic injection for the first adapter
- [ ] One shared retrieval core for MCP and auto-injection
- [ ] `loopmind recall`, `loopmind explain`
- [ ] Latency benchmark in CI
 
**Exit criteria**
- [ ] Recall p95 under 60 ms on reference hardware
- [ ] Hook overhead still in budget
- [ ] Pass rate equal or better than baseline
- [ ] Token reduction measured on the full set *and* per task class
- [ ] Unfavourable task classes reported, not hidden
 
> This is where the primary goal is proved or disproved. If it fails, investigate — do not relax the benchmark.
 
### Phase 3 — Invalidation, trust, recovery
 
- [ ] Dependency-specific preconditions (not just repo SHA)
- [ ] Lifecycle states: candidate → verified → active → degraded → stale → superseded → rejected
- [ ] Trust scoring (start simple; no Thompson sampling until justified)
- [ ] Related-failure attribution
- [ ] Versioned auto-repair
- [ ] Backup, restore, crash recovery, reprocessing
 
**Exit criteria**
- [ ] A relevant refactor suppresses the procedure
- [ ] An unrelated refactor does not
- [ ] A new successful trace creates a replacement version
- [ ] Old versions remain auditable
- [ ] Stale recall rate within guardrail
- [ ] Agent works normally when Loopmind is stopped
 
### Phase 4 — Multi-agent
 
- [ ] Adapter 1 hardened
- [ ] Adapter 2
- [ ] Adapter 3
- [ ] Adapter 4
- [ ] Shared contract tests, compatibility matrix
- [ ] Cross-agent reuse benchmark
 
**Exit criteria**
- [ ] Two different agents create and reuse procedures in one project
- [ ] Unsupported capabilities degrade gracefully
- [ ] Project boundaries enforced
 
### Phase 5 — Team sharing
 
- [ ] Backend, Postgres + pgvector, authz
- [ ] Sync protocol, conflict handling
- [ ] Opt-in sharing with sanitization
- [ ] Audit log, revocation
 
**Exit criteria**
- [ ] Two external teams use it daily for a month
- [ ] Zero raw transcript uploads, verified by inspection
- [ ] Cross-project access tests pass
 
### Phase 6 — Packaging and monetization
 
- [ ] npm package, docs site, quick start
- [ ] License decision made and reviewed
- [ ] Edition boundaries defined
- [ ] Willingness-to-pay validated on collaboration and governance, not on the local store
 
---
 
## Open blockers
 
Only things actively blocking the current phase. Move resolved ones to the decision log.
 
| # | Blocker | Since | Owner | Next action |
| --- | --- | --- | --- | --- |
| 1 | Local-only mode vs cloud synthesis — PRD §10.2 and §11.4 contradict | 2026-12-27 | | Decide: pause synthesis offline, or ship a local abstraction model |
| 2 | First adapter choice must match daily driver | 2026-12-27 | | Confirm which agent is used daily |
| 3 | Injected procedure format unspecified | 2026-12-27 | | Write one literal ~300-token example |
 
---
 
## Decision log
 
Append only. Never rewrite a row — supersede it with a new one.
 
| Date | Decision | Why | Revisit when |
| --- | --- | --- | --- |
| 2026-12-27 | Procedural memory only, not general memory | Keeps scope provable | Evidence shows an adjacent capability is required |
| 2026-12-27 | Local SQLite by default | Local-first, no server to run | Team sharing validated |
| 2026-12-27 | Shell hook first, Go only if needed | Avoid a second language without evidence | 5 ms target cannot be met |
| 2026-12-27 | TypeScript for CLI and daemon | Distribution via npx decides this | Measured performance forces a change |
| 2026-12-27 | No LLM call on recall hot path | 60 ms budget | Only if the latency thesis itself changes |
| 2026-12-27 | Goal restated per task class | Full-set 70–80% is arithmetically unreachable at 50/30/20 | Benchmark mix changes |
 
---
 
## Session log
 
One line per session. Date, what moved, what you learned. Keep it short enough that you actually write it.
 
| Date | What moved | What I learned |
| --- | --- | --- |
| 2026-12-27 | PRD and roadmap v1.0 drafted; name chosen | Full-set token target was unreachable as written |
 
---
 
## Stop conditions
 
Check these honestly at every phase gate. If any is true, stop and reassess rather than adding features.
 
- [ ] Verified procedures do not reduce repeat-task exploration
- [ ] Pass rate regresses when procedures are injected
- [ ] The abstraction is no better than a hand-maintained instruction file
- [ ] Synthesis cost cannot be amortized at realistic repeat counts
- [ ] Stale procedures cannot be reliably suppressed
- [ ] Hook overhead drives uninstalls
- [ ] Privacy constraints cannot be met
 
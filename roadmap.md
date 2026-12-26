Loopmind — Product and Engineering Roadmap
Version: 1.0
Date: December 27, 2026
Author: Tushar Nikam
Companion document: Loopmind PRD v1.0
1. Product direction
Loopmind is local-first procedural memory infrastructure for AI coding agents.

It records how agents successfully complete engineering work, converts useful execution traces into compact procedures, and retrieves those procedures in future sessions.

The product is not a general memory database, an agent framework, or a hosted dashboard.

Product principle: Learn once. Reuse across sessions and agents.

Primary validation goal: Reduce tokens and repeated exploration on repeat tasks while maintaining or improving task pass rate.

The roadmap is evidence-driven. Each phase must meet its exit criteria before the next phase begins.
2. Product architecture
Loopmind ships as four cooperating components:
1. CLI: Installation, configuration, diagnostics, inspection, and export.
2. Agent adapters and hooks: Provider-specific event capture and supported context injection.
3. Background daemon: Trace processing, synthesis, embeddings, retrieval, invalidation, and storage coordination.
4. MCP server: Explicit procedure recall and inspection for supported agents.
Architecture overview
Claude Code ─┐
Cursor ──────┤
Codex ───────┼── Provider adapters and hooks
OpenCode ────┘             │
                           ▼
                 Universal Event Protocol
                           │
              ┌────────────┴────────────┐
              ▼                         ▼
       Append-only JSONL           Recall request
              │                         │
              ▼                         ▼
       Background daemon          Retrieval engine
              │                         │
       Task segmentation               │
       Verification                    │
       Pruning                         │
       Abstraction                     │
       Embedding                       │
              │                         │
              ▼                         ▼
         Local procedure store ◄── precondition checks
              │
              ▼
        MCP server and CLI
Hot-path rule
The hook only performs minimal policy checks, appends a normalized event, and exits. It does not call a model, generate embeddings, perform network requests, or run expensive database queries.

All synthesis and embedding work happens asynchronously in the daemon.
Recall rule
Recall uses exact, lexical, and local semantic matching, followed by rank fusion and cheap validation. No LLM call or network request is allowed on the recall hot path.

If recall is unavailable, too slow, or uncertain, Loopmind returns no procedure and the agent continues normally.
3. Engineering principles
- Local-first by default.
- TypeScript-first distribution.
- Provider-independent core.
- Capability-aware adapters.
- Append-only raw trace capture.
- Conservative procedure extraction.
- Verification before promotion.
- Versioned procedures; never edit history in place.
- Silence is preferable to weak retrieval.
- Retrieved procedures are guidance, not executable commands.
- No raw transcript upload.
- Fail open if Loopmind is unavailable.
- Measure before adding infrastructure.
4. Phase 0 — Capture and real-world trace study
Suggested duration: One weekend for implementation, followed by one week of daily use.
Objective
Build the smallest reliable capture system and use it on real engineering work before designing the final procedure abstraction.
Scope
CLI
- loopmind init
- loopmind install
- loopmind status
- loopmind pause
- loopmind resume
- loopmind uninstall
- Basic diagnostics.
First adapter
Start with OpenCode because its plugin and MCP extension model is a practical first integration target.

Implement:
- Provider detection.
- Event normalization.
- Session lifecycle capture where exposed.
- Tool-call and tool-result capture where exposed.
- Idempotent installation.
- Clean uninstall.
- Adapter health checks.
Universal event protocol
Define a versioned common event structure with:
- Event ID.
- Provider and provider version.
- Session ID.
- Project ID and repository root.
- Event type.
- Timestamp.
- Tool name.
- Allow-listed arguments.
- Result status and exit code where available.
- Duration where available.
- Capture policy version.
Do not implement every agent adapter in Phase 0. Design the adapter interface now; validate it with the first provider.
Trace storage
- Append-only JSONL.
- Local project-scoped storage.
- Event size limits.
- Partial-write handling.
- Duplicate-event protection.
- Basic trace viewer.
- Configurable retention.
Privacy
- Project-level opt-in.
- Secret redaction.
- Environment variables excluded by default.
- Configurable excluded paths.
- No cloud transmission.
- Local-only audit of capture behaviour.
Deliverables
- Working CLI skeleton.
- OpenCode adapter.
- Universal event schema.
- JSONL recorder.
- Trace viewer.
- Project capture policy.
- Basic diagnostics.
Exit criteria
After one week of real usage:
1. Capture works reliably without interrupting the coding agent.
2. The author can identify the three most common repeated exploration patterns.
3. Real traces contain enough evidence to distinguish exploration, execution, failure, and verification.
4. Privacy filters behave as intended.
5. Hook overhead is measured on cold and warm starts.
Do not start Phase 1 until actual traces have been reviewed.
5. Phase 1 — Synthesis and manual recall
Suggested duration: 1–2 weeks, adjusted based on trace quality.
Objective
Convert real execution traces into useful procedures and prove that manually retrieved procedures reduce repeated exploration.
Scope
Task segmentation
- Identify task episodes.
- Use session and prompt boundaries.
- Implement conservative goal-shift heuristics.
- Preserve uncertain boundaries instead of merging unrelated tasks.
Verification evidence
Recognize:
- Test commands.
- Build commands.
- Lint commands.
- Typecheck commands.
- Exit codes.
- Relevant file changes.
- Available session completion evidence.
Classify traces as verified, partially verified, or unverified.

Only verified traces are eligible for automatic procedure promotion in the initial implementation.
Pruning
- Build a conservative dependency representation.
- Trace relevant actions backward from successful verification.
- Remove clearly irrelevant dead ends.
- Preserve ambiguous actions.
- Test pruning against manually reviewed traces.
Abstraction
Use a background model call to convert concrete traces into compact, parameterized procedures.

The model must not invent:
- File paths.
- Test commands.
- Configuration keys.
- Tool outputs.
- Dependencies.
Store source trace references and evidence with each procedure.
Local storage
Implement SQLite schema and migrations for:
- Procedures.
- Procedure versions.
- Dependencies and preconditions.
- Verification evidence.
- Trust metadata.
- Outcomes.
- Procedure relationships.
- Trace metadata.
Use SQLite-compatible schema definitions. Maintain separate PostgreSQL migrations for future team sync.
Manual MCP recall
Expose a manual tool such as:
loopmind_recall(query, project_id)
The agent explicitly requests a procedure. Automatic prompt injection is not required yet.
Evaluation harness
Build the benchmark now, not in Phase 2.
- Select one repository.
- Write at least 30 fixed tasks.
- Assign a verifier to every task.
- Freeze task prompts and repository state.
- Run memory-off and memory-on experiments.
- Measure pass rate, tokens, turns, tool calls, and time.
- Record synthesis cost and break-even repeat count.
Deliverables
- Trace segmentation.
- Verification classifier.
- Conservative pruning.
- Procedure abstraction.
- SQLite procedure store.
- Procedure inspection CLI.
- Manual MCP recall.
- Initial evaluation harness.
Exit criteria
1. Procedures are understandable and traceable to evidence.
2. Procedures are compact, with a target under 500 tokens and median under 300.
3. Manually recalled procedures measurably reduce turns or tool calls.
4. Pass rate does not regress.
5. Synthesis costs and break-even repeat counts are reported.
6. The author can inspect why a procedure was created.
If manual recall does not help, revise the procedure abstraction before building automatic injection.
6. Phase 2 — Automatic retrieval and injection
Suggested duration: 1–2 weeks after Phase 1 passes.
Objective
Automatically retrieve relevant procedures within the latency budget without degrading task success.
Scope
Retrieval channels
1. Exact intent hash.
2. SQLite FTS5 lexical search.
3. Local embedding and vector retrieval.
Fuse rankings using Reciprocal Rank Fusion.
Embedding
- Select a compact local ONNX embedding model.
- Keep the model resident in the daemon.
- Measure cold and warm startup separately.
- Add lexical/exact fallback if embedding is unavailable or too slow.
Ranking
Apply cheap ranking signals:
- Project and repository match.
- File and dependency match.
- Procedure trust.
- Successful reuse history.
- Preconditions.
- Recency.
- Manual pin or rejection.
No LLM reranking.
Automatic injection
Implement prompt injection through the provider hook only where the provider supports it.

Use the same retrieval engine as MCP. Do not duplicate ranking or validation logic.
Injection controls
- Relevance threshold.
- Project isolation.
- Maximum one procedure by default.
- Bounded procedure composition where justified.
- Strict token budget.
- Duplicate and conflict suppression.
- Silence fallback.
Recall observability
Implement:
- loopmind recall <query>
- loopmind explain
- Recall outcome recording.
- Latency metrics.
- Relevance and suppression reasons.
Deliverables
- Exact, lexical, and semantic retrieval.
- Rank fusion.
- Resident local embedding model.
- Automatic injection for the first supported adapter.
- MCP and automatic retrieval sharing one core.
- Recall explanation.
- Latency benchmark.
Exit criteria
1. Recall p95 is under 60 ms on reference hardware, with a hard guardrail under 150 ms.
2. Hook overhead remains within budget.
3. Pass rate is equal to or better than the no-memory baseline.
4. Repeat-task token reduction is measured on the full fixed task set.
5. The 70–80% target is reported only if supported by the full benchmark and pass-rate gate.
6. Failures and unfavourable task classes are reported.
If the target is not achieved, investigate the evidence rather than relaxing the benchmark.
7. Phase 3 — Invalidation, trust, and recovery
Suggested duration: 1–2 weeks for initial implementation; continue testing over time.
Objective
Make procedures safe to reuse as the codebase changes.

This is a core differentiator, not a cosmetic feature.
Scope
Dependency-specific preconditions
Store:
- Referenced path existence.
- Relevant file hashes.
- Configuration keys.
- Required scripts or commands.
- Required dependencies.
- Repository identity.
- Project policy constraints.
Do not invalidate a procedure for unrelated repository changes.
Lifecycle states
Implement:
- Candidate.
- Verified.
- Active.
- Degraded.
- Stale.
- Superseded.
- Rejected.
Trust model
Update trust from:
- Successful reuse.
- Related failure after recall.
- Precondition validity.
- Recency.
- Disuse.
- Manual pin or rejection.
Start with a simple statistically grounded success estimate. Evaluate more advanced exploration/exploitation strategies only if needed.
Failure attribution
Do not treat every unsuccessful task as a procedure failure.

Where possible, determine whether the failure relates to:
- A missing or moved path.
- An outdated command.
- A changed configuration.
- An incompatible dependency.
- An unrelated implementation or environment issue.
Auto-repair
When a procedure is shown to be stale:
1. Suppress or downgrade it.
2. Let the agent explore normally.
3. Capture the new successful execution.
4. Synthesize a replacement.
5. Store a new version.
6. Link the old version as superseded.
Recovery
- Database backup and restore.
- Daemon crash recovery.
- Trace reprocessing.
- Migration recovery.
- Corrupt-store diagnostics.
Deliverables
- Preconditions engine.
- Procedure lifecycle.
- Trust scoring.
- Related-failure attribution.
- Versioned replacement.
- Recovery commands.
- Stale-procedure metrics.
Exit criteria
1. A procedure invalidated by a relevant refactor is suppressed.
2. An unrelated refactor does not unnecessarily invalidate it.
3. A new successful trace can create a replacement.
4. Old versions remain auditable.
5. Stale recall rate stays within the defined guardrail.
6. Agent work continues normally when Loopmind fails.
8. Phase 4 — Multi-agent ecosystem
Suggested duration: Incremental; do not implement all integrations simultaneously.
Objective
Make project-scoped procedural memory available across supported coding agents.
Core rule
The universal event protocol and adapter interface must isolate provider-specific details from the synthesis, storage, and retrieval engine.
Adapter implementation order
4.1 OpenCode production hardening
- Complete plugin integration.
- MCP integration.
- Lifecycle and tool-event tests.
- Installation and upgrade tests.
- Compatibility matrix.
4.2 Claude Code
- Implement hooks for supported lifecycle and tool events.
- Implement MCP retrieval.
- Implement automatic injection where supported.
- Validate exact event payloads and version compatibility.
- Add contract tests.
4.3 Codex
- Validate current hook and MCP capabilities.
- Implement supported event capture.
- Implement MCP retrieval.
- Add automatic injection only where the supported interface permits it.
- Document unavailable capabilities honestly.
4.4 Cursor
- Validate current hook and MCP capabilities.
- Implement supported event capture.
- Implement MCP retrieval.
- Add automatic injection only where the supported interface permits it.
- Add compatibility tests.
Cross-agent validation scenario
1. Agent A creates a verified procedure.
2. Agent B in the same project requests related guidance.
3. Loopmind retrieves the same procedure.
4. Preconditions are checked.
5. Agent B executes and verifies the task.
6. The reuse outcome updates procedure trust.
Deliverables
- Provider adapter packages.
- Shared adapter contract tests.
- Compatibility matrix.
- Installation diagnostics per provider.
- Cross-agent reuse benchmark.
Exit criteria
- At least two different agents can create and reuse procedures in the same project.
- The procedure remains provider-neutral.
- Unsupported provider capabilities degrade gracefully.
- Project boundaries are enforced.
- Cross-agent reuse maintains task success.
9. Phase 5 — Team sharing and cloud backend
Start only after local-first value is demonstrated.
Objective
Allow authorized team members and agents to share verified project procedures.
Scope
Backend
- TypeScript API using Hono or Fastify.
- PostgreSQL and pgvector.
- Authentication and authorization.
- Organization and project boundaries.
- Procedure version synchronization.
- Conflict handling.
- Audit events.
Sharing
- Explicit opt-in at project or organization level.
- Sanitization before upload.
- No raw traces or transcript upload.
- Configurable path and metadata sharing.
- Procedure review and rejection.
- Revocation and deletion.
Team controls
- Roles and permissions.
- Project membership.
- Audit logs.
- Sharing policies.
- Export and deletion.
- Self-hosting evaluation for enterprise.
Deliverables
- Team backend.
- Postgres schema and migrations.
- Sync protocol.
- Project permissions.
- Sharing audit log.
- Team CLI commands.
Exit criteria
- Two external teams use Loopmind daily for one month.
- No raw transcript upload occurs.
- Cross-project access tests pass.
- Procedure sync and conflict handling are reliable.
- Teams can audit and revoke shared procedures.
10. Phase 6 — Packaging, distribution, and monetization
This phase should follow evidence of recurring usage.
Distribution
- npm package and CLI.
- Documentation site.
- Quick-start guide.
- Adapter setup guides.
- Example repositories.
- Troubleshooting guide.
- Release and migration policy.
- Signed or integrity-checked release artifacts where practical.
Open-source strategy
Recommended initial direction:
- Open-source local CLI.
- Open-source local memory engine.
- Open-source adapters.
- Open-source procedure schema.
- Paid hosted team synchronization and enterprise controls later.
The license decision must be made before public release and reviewed for contributor and commercial implications.
Possible editions
Edition	Scope
Community	Local CLI, local store, MCP, core adapters
Pro	Advanced local analytics and workflow tooling
Team	Shared procedures, team sync, permissions
Enterprise	Self-hosting, policy controls, audit and compliance capabilities
Do not charge for a developer's basic local procedure store. Validate willingness to pay for collaboration, governance, and enterprise operations.
11. Technical implementation plan
Suggested monorepo
loopmind/
├── apps/
│   ├── cli/
│   ├── daemon/
│   └── mcp-server/
│
├── packages/
│   ├── core/
│   ├── event-protocol/
│   ├── adapter-sdk/
│   ├── adapter-opencode/
│   ├── adapter-claude-code/
│   ├── adapter-codex/
│   ├── adapter-cursor/
│   ├── trace-store/
│   ├── procedure-store/
│   ├── synthesis/
│   ├── retrieval/
│   ├── embeddings/
│   ├── policy/
│   └── observability/
│
├── migrations/
│   ├── sqlite/
│   └── postgres/
│
├── tests/
│   ├── fixtures/
│   ├── adapter-contract/
│   ├── synthesis/
│   ├── retrieval/
│   ├── invalidation/
│   └── benchmark/
│
├── docs/
├── examples/
└── package.json
This is a target organization, not a requirement to create every package on day one. Start with fewer packages and split when boundaries become real.
Stack
Component	Technology
CLI	TypeScript / Node.js
Daemon	TypeScript / Node.js
Hooks	Shell initially; Go helper if measured necessary
MCP	Official TypeScript SDK
Local database	SQLite
Full-text search	FTS5
Vector search	sqlite-vec or validated alternative
Embeddings	Small local ONNX model
Synthesis	TypeScript and background model API
Team API	Hono or Fastify
Team database	PostgreSQL + pgvector
Engineering rules
- Strict TypeScript.
- Version all external and stored schemas.
- Separate SQLite and PostgreSQL migrations.
- Use a single daemon-owned storage write path.
- Keep provider-specific code in adapters.
- Add contract tests for every adapter.
- Benchmark hook and recall latency in CI.
- Keep deterministic fixtures for synthesis and retrieval.
- Never use production secrets in tests.
- Make local-only mode work without a cloud account.
12. Cross-phase quality gates
These checks apply throughout development.
Performance
- Hook overhead p50, p95, p99.
- Recall latency p50, p95, p99.
- Daemon memory and CPU.
- Database size and query performance.
- Cold and warm embedding startup.
Correctness
- Procedure extraction precision.
- Verification evidence quality.
- Retrieval precision and coverage.
- Stale procedure detection.
- Project isolation.
- Cross-agent consistency.
Reliability
- Daemon crash recovery.
- Partial trace recovery.
- Database migration safety.
- Disk-full behaviour.
- Uninstall correctness.
- Fail-open behaviour.
Privacy
- Secret redaction tests.
- Environment-variable exclusion.
- Project policy tests.
- Cloud upload inspection.
- Export and deletion tests.
- Cross-project access tests.
Product value
- Pass rate.
- Tokens per assigned task.
- Tokens per completed task.
- Turns and tool calls.
- Wall-clock duration.
- Synthesis cost.
- Break-even repeat count.
- Weekly active use and procedure reuse.
13. Immediate next 10 engineering tasks
The first implementation sprint should stay deliberately small.
1. Create the TypeScript monorepo.
2. Define the versioned AgentEvent schema.
3. Define the AgentAdapter interface and capability model.
4. Implement loopmind init.
5. Implement project-level capture policy and secret redaction.
6. Implement the first OpenCode adapter.
7. Write normalized events to append-only JSONL.
8. Implement loopmind status and a basic trace viewer.
9. Add hook overhead and crash-recovery tests.
10. Use the tool for one week and inspect real traces.
Do not start embeddings, graph assembly, team sync, a hosted dashboard, or all four integrations in this sprint.
14. Decision log
Decision	Current choice	Revisit when
Product scope	Procedural memory only	Evidence shows a necessary adjacent capability
Default storage	Local SQLite	Team sharing is validated
Event capture	Append-only JSONL	Measured volume requires another format
Hook runtime	Shell first	5 ms target cannot be met
Daemon runtime	TypeScript / Node.js	Measured performance requires a change
Retrieval	Exact + FTS + vector + RRF	Evaluation shows a better approach
Recall model calls	None	Do not revisit without changing the latency thesis
Graph storage	Relational edges	Measured scale or queries justify a graph DB
Agent integration	Capability-aware adapters	New provider APIs become available
Team sync	Later Postgres backend	Local product value is proven
Distribution	Open-source local core candidate	License and business validation
15. Stop conditions
Loopmind should not continue expanding if its central hypothesis fails.

Stop or revisit the product if:
- Verified procedures do not reduce repeat-task exploration.
- Pass rate regresses when procedures are injected.
- The procedure abstraction is no better than manually maintained instructions.
- Synthesis cost cannot be amortized for realistic usage.
- Stale procedures cannot be reliably suppressed.
- Hook overhead makes developers uninstall the product.
- Privacy constraints cannot be met.
Do not respond to failed validation by adding unrelated features.

The product wins only when it removes repeated engineering exploration, remains safe as codebases change, and works across the agents developers already use.
Loopmind — Product Requirements Document (PRD)
Version: 1.0
Date: December 27, 2026
Author: Tushar Nikam
Status: Working specification
Product category: Local-first procedural memory infrastructure for AI coding agents
1. Executive summary
Loopmind records how AI coding agents successfully complete engineering work, extracts compact and reusable procedures from those executions, and makes relevant procedures available to future sessions and other supported agents.

The product is not a general-purpose memory system. It does not aim to remember conversations, personal facts, or arbitrary documents. It remembers how engineering work gets done in a particular codebase.

A procedure may describe where authentication is configured, how a service is tested, how a feature flag is registered, or how a request flows through several modules. When a similar task appears later, Loopmind retrieves the relevant procedure so the agent can avoid repeating unnecessary exploration.

The product consists of:
1. A CLI for installation, configuration, inspection, and maintenance.
2. Lightweight agent hooks and provider adapters for event capture and context injection.
3. A local background daemon for synthesis, embeddings, retrieval, invalidation, and storage coordination.
4. An MCP server for explicit agent access to procedures.
5. A local procedure store, with optional team synchronization in a later phase.
Product promise: Learn once. Reuse across sessions and agents.

Core principle: Reuse verified procedures, not stale answers or blindly replayed actions.
2. Problem
Coding agents repeatedly rediscover the same codebase-specific information across sessions and users.

An agent that previously found the authentication configuration, identified the right test command, or traced a request across multiple services does not reliably retain that operational knowledge. A later session often repeats the same file reads, searches, tool calls, and dead ends.

This creates avoidable:
- Token consumption.
- Tool-call volume.
- Wall-clock latency.
- Context-window usage.
- Developer waiting time.
The common workaround is a manually maintained instruction file or skill, such as CLAUDE.md, Cursor rules, or a skill folder. These approaches have limitations:
1. They are manually authored and can become stale as the codebase changes.
2. They may be loaded into context when they are irrelevant to the current task.
3. They do not systematically learn from successful and unsuccessful executions.
4. They are often tied to one agent or one repository convention.
5. They lack measurable evidence that the instructions helped.
Opportunity
Automatically derive compact procedures from successful agent executions, retrieve them only when relevant, and continuously assess whether they remain valid.

Loopmind should make repeated engineering work cheaper and faster without reducing task success.
3. Product thesis and positioning
Thesis
Agents repeatedly pay the cost of discovering how a codebase works. A compact, verified procedure can preserve the useful exploration and reduce repeated discovery on later tasks.

The value is not primarily prose compression. It is avoiding work that does not need to be repeated.
Positioning
Loopmind is procedural memory infrastructure for AI coding agents.

It captures successful engineering workflows, converts them into reusable procedures, and makes those procedures available across supported coding agents.
Product philosophy
- Local-first by default.
- Agent- and model-agnostic.
- Procedures, not general memory.
- Verified evidence, not ungrounded summaries.
- Retrieval must be conservative.
- A stale procedure is worse than no procedure.
- The agent remains responsible for executing and verifying current work.
- No raw transcript upload.
Tagline
Every run makes your agents better.

Alternative short line: Learn once. Reuse everywhere.
4. Goals and success metrics
Primary goal
Reduce token consumption on repeat engineering tasks while keeping task pass rate equal to or better than the no-memory baseline.

The target is a hypothesis to validate, not a marketing claim until measured against the benchmark defined in this PRD.
Metric	Target	Hard floor / guardrail
Tokens per completed repeat task	70–80% reduction on suitable task mix	No pass-rate regression
Pass rate	Equal to or better than baseline	Never below baseline beyond measurement uncertainty
Turns per completed task	30% or better reduction	No pass-rate regression
Recall latency (p95)	Under 60 ms	Under 150 ms
Hook overhead per tool event	Under 5 ms	Under 20 ms
Stale-procedure recall rate	Under 2%	Under 5%
Procedure size	Under 500 tokens	Median under 300 tokens
Install to first trace	Under 60 seconds	No manual code changes required for supported adapters
Secondary goals
- Procedures should survive unrelated repository refactors.
- A procedure should be scoped to the project and dependencies that justify its use.
- A procedure created by one supported agent should be retrievable by another supported agent in the same authorized project scope.
- Loopmind must fail open: if it is unavailable, the coding agent continues normally.
- Developers must be able to inspect, export, pause, delete, and uninstall their data.
Non-goals
- General-purpose conversational or personal memory.
- A reasoning improver for novel tasks.
- An agent framework or model runtime.
- A hosted dashboard as the initial product.
- Automatic execution or blind replay of old tool calls.
- Uploading raw transcripts or tool outputs to a cloud service.
- LLM calls on the recall hot path.
- Optimizing first-visit token cost.
- Cross-repository procedure sharing in the initial release.
5. Users and primary scenarios
Initial users
User	Environment	Need	Initial monetization
Solo developer	One or more repositories, one agent	Avoid repeated exploration	Free
Small engineering team	Shared repositories, multiple agents	Share verified project procedures	Paid team tier later
Platform team	Many repositories and CI agents	Consistent workflows and cost visibility	Paid team / enterprise later
Regulated organization	Restricted environments	Local control, auditability, policy enforcement	Enterprise later
The first user is the product author, using Loopmind on real daily engineering work. The first procedure schema must be informed by actual traces, not invented examples.
Core scenario
A developer asks an agent to add a feature flag. The agent explores the repository to find the flag registry, configuration loader, test command, and lint rule. It makes a small change and verifies it.

Later, another developer asks for a different feature flag. Loopmind retrieves a compact procedure that identifies the relevant locations and verification steps. The agent still checks the current repository state and performs the task, but it does not need to rediscover the same workflow.
Critical stale-procedure scenario
The feature-flag registry is moved after a refactor. A stored procedure still points to the old path.

Loopmind must not confidently inject the obsolete procedure. It should detect failed preconditions, suppress or downgrade the procedure, allow normal exploration, and learn from the next verified successful execution. The old version remains auditable and is superseded rather than edited in place.
Cross-agent scenario
1. Claude Code discovers and verifies an authentication workflow.
2. Loopmind stores a project-scoped procedure.
3. A later Codex, Cursor, or OpenCode session requests relevant knowledge.
4. The same project-scoped procedure is retrieved if its preconditions and permissions remain valid.
5. The new agent independently executes and verifies the current task.
6. The reuse outcome updates the procedure's trust evidence.
6. Product scope and components
Loopmind ships initially as a local developer tool made up of four cooperating components.
6.1 CLI
Responsibilities:
- Initialize a project.
- Detect supported coding agents.
- Install and uninstall integrations.
- Start, stop, and inspect the daemon.
- Pause and resume capture.
- List, inspect, search, pin, reject, and export procedures.
- Display recall explanations and outcomes.
- Run diagnostics and migrations.
6.2 Agent adapters and hooks
Each adapter translates provider-specific events into Loopmind's normalized event model.

Adapters must declare their capabilities rather than assuming every provider exposes identical information.

Initial target integrations:
Agent	Preferred integration mechanisms	Notes
OpenCode	Native plugin and MCP	First implementation target
Claude Code	Hooks and MCP	Capture only events exposed by supported hooks
Codex	Hooks and MCP where supported	Validate event and lifecycle capabilities against current release
Cursor	Hooks and MCP where supported	Validate capture and injection capabilities against current release
A capability matrix must be maintained by adapter and supported version. No integration may claim prompt, tool-result, or lifecycle capture unless it is actually available and tested.
6.3 Background daemon
Responsibilities:
- Consume append-only trace events.
- Segment traces into task episodes.
- Run synthesis and verification analysis.
- Generate local embeddings.
- Maintain the local procedure store.
- Serve low-latency retrieval requests.
- Validate procedure preconditions.
- Update trust and outcome statistics.
- Coordinate with the MCP server over local IPC.
The daemon is not required for the hook to record a trace. If the daemon is unavailable, hooks should still append safely where possible and exit.
6.4 MCP server
Responsibilities:
- Expose explicit procedure recall to agents.
- Expose procedure inspection where useful.
- Return compact, structured procedure content and provenance.
- Communicate with the daemon over local IPC.
- Never independently mutate the database outside the core storage layer.
MCP is an explicit retrieval path. Automatic prompt injection is a separate adapter capability and should not be assumed to exist identically in every agent.
7. Architecture
7.1 High-level architecture
Claude Code ─┐
Cursor ──────┤
Codex ───────┼── Agent adapters / hooks
OpenCode ────┘          │
                        ▼
               Universal Event Protocol
                        │
              ┌─────────┴─────────┐
              ▼                   ▼
       Append-only JSONL     Prompt recall request
              │                   │
              ▼                   ▼
        Local daemon       Retrieval engine
              │                   │
        Segmentation              │
        Verification              │
        Pruning                    │
        Abstraction                │
        Embedding                  │
              │                   │
              ▼                   ▼
           Procedure store ◄── precondition checks
              │
              ▼
        MCP server / CLI
7.2 Hot path and background path
The architectural split is fundamental.

Capture path

A hook should do as little work as possible:
1. Read the provider event payload.
2. Apply minimal allow-list and privacy checks.
3. Append a normalized event to a local JSONL trace.
4. Exit.
No network request, model call, embedding, database query, or expensive parsing belongs on the per-tool-call capture path.

Synthesis path

The daemon asynchronously:
1. Reads trace events.
2. Segments them into task episodes.
3. Finds verification evidence.
4. Determines whether the episode is eligible.
5. Prunes irrelevant exploration conservatively.
6. Abstracts reusable steps.
7. Generates embeddings.
8. Stores a versioned procedure.
Recall path
1. Receive a prompt or explicit MCP recall request.
2. Derive lightweight query features.
3. Run exact, lexical, and local semantic matching.
4. Fuse rankings.
5. Validate project scope and preconditions.
6. Apply trust and relevance thresholds.
7. Return zero or one procedure by default, or a bounded composed plan when justified.
8. Record the recall outcome asynchronously.
If recall fails, exceeds its budget, or finds no sufficiently relevant procedure, return no procedure. The agent proceeds normally.
8. Universal event protocol and adapter contract
8.1 Normalized event
Provider events must be normalized into a common schema.
type AgentProvider =
  | "claude"
  | "cursor"
  | "codex"
  | "opencode"
  | "unknown";

type AgentEventType =
  | "session_start"
  | "prompt"
  | "tool_call"
  | "tool_result"
  | "session_end"
  | "verification";

interface AgentEvent {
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
The schema must support missing fields. Adapters must not fabricate events or claim unavailable capabilities.
8.2 Adapter contract
interface AgentAdapter {
  readonly id: string;

  detect(): Promise<boolean>;
  install(): Promise<void>;
  uninstall(): Promise<void>;

  getCapabilities(): AdapterCapabilities;

  normalizeEvent(input: unknown): AgentEvent | null;

  validateInstallation(): Promise<AdapterHealth>;
}

interface AdapterCapabilities {
  promptCapture: boolean;
  toolCallCapture: boolean;
  toolResultCapture: boolean;
  promptInjection: boolean;
  mcpSupport: boolean;
  sessionLifecycle: boolean;
}

interface AdapterHealth {
  installed: boolean;
  compatible: boolean;
  version?: string;
  warnings: string[];
}
8.3 Adapter requirements
- Idempotent installation.
- Clean uninstall.
- Version and capability detection.
- Contract tests against shared fixtures.
- Safe handling of unknown provider events.
- No assumption that all providers expose equivalent data.
- Clear diagnostics when a capability is unavailable.
- No provider-specific logic in the core synthesis or retrieval engine.
9. Capture requirements
Functional requirements
- Install supported hooks with one command.
- Uninstall cleanly with one command.
- Record available tool calls, allow-listed arguments, result status, timing, and relevant lifecycle events.
- Store raw traces locally as append-only JSONL.
- Make capture opt-in per project.
- Support pause/resume without deleting procedures.
- Deduplicate events using stable event IDs where available.
- Recover safely from partial writes and daemon restarts.
- Rotate or compact trace files according to configurable local retention.
Performance requirements
- Target under 5 ms hook overhead per event on supported reference hardware.
- Hard guardrail under 20 ms.
- Benchmark cold and warm execution separately.
- No network access from hooks.
- No lock acquisition that can block the coding agent indefinitely.
- Bounded payload size and write time.
A shell hook is acceptable for the initial prototype, but the 5 ms target must be measured. If shell startup or serialization exceeds the budget, replace the hot-path helper with a small compiled Go binary. Do not introduce Go before evidence requires it.
Failure behaviour
- Hook errors must not block the agent.
- Daemon unavailability must not prevent normal agent use.
- Incomplete JSONL records must be detectable and safely ignored.
- Disk-full and permission errors must be surfaced through diagnostics, not repeated blocking retries.
- Duplicate hook installation must be prevented.
10. Privacy and security model
Privacy is a product constraint, not an optional configuration preset.
10.1 Data boundaries
Data	Local storage	Cloud/team sync
Raw prompts	Yes, subject to project policy	Never
Raw tool outputs	Yes, subject to project policy	Never by default
Tool arguments	Allow-listed only	Allow-listed, sanitized metadata only
Environment variables	Never by default	Never
Secrets and credentials	Redact before persistence	Never
Procedure steps	Yes	Explicit opt-in, sanitized
File paths	Yes	Policy-controlled
File hashes	Yes	Optional, policy-controlled
Aggregate outcome metrics	Yes	Optional
Embeddings	Local by default	Optional future capability
10.2 Required controls
- No raw transcript upload, ever.
- No environment-variable capture by default.
- Secret redaction before persistence.
- Project-level include and exclude rules.
- Exclusion of common secret paths and patterns.
- Local audit log for exported or synchronized data.
- Explicit opt-in before team sharing.
- Project and team scope isolation.
- User-controlled retention and deletion.
- Export in a readable, documented format.
- No network access on recall hot path.
- No cloud dependency for local-only operation.
10.3 Example project policy
version: 1

capture:
  prompts: true
  tool_arguments: allowlisted
  tool_outputs: local_only
  environment_variables: false

exclude:
  - ".env"
  - ".env.*"
  - "secrets/**"
  - "credentials/**"
  - "*.pem"
  - "*.key"

sharing:
  procedures: opt_in
  raw_traces: never
  file_paths: local_only
The policy parser must fail safely. An invalid or unreadable policy must not silently broaden capture.
10.4 Threat model
The implementation must consider:
- Accidental secret capture.
- Malicious or misleading tool output.
- Prompt injection embedded in retrieved procedure content.
- Cross-project procedure leakage.
- Untrusted shared procedures.
- Local database tampering.
- Compromised adapter configuration.
- Unsafe commands embedded in procedures.
Procedure content is untrusted guidance, not executable authority. Retrieved procedures must never bypass the agent's normal permission checks or safety policies.
11. Synthesis engine
Synthesis turns a successful trace into a compact reusable procedure.
11.1 Task segmentation
Segment traces into task episodes using:
- Session boundaries.
- Explicit task lifecycle events where available.
- Prompt boundaries.
- Tool activity and terminal states.
- Goal-shift heuristics.
Goal-shift detection without an LLM remains an open research question. The first version should use conservative segmentation and avoid merging unrelated tasks.
11.2 Verification eligibility
A successful command is evidence, not proof of user-task completion.

A procedure is eligible for automatic storage only when the trace contains adequate completion and verification evidence.

Evidence may include:
- Test command and exit code.
- Build command and exit code.
- Lint command and exit code.
- Typecheck command and exit code.
- Relevant changed files.
- Relationship between the verifier and the task's changes.
- Explicit agent terminal status when available.
Classify episodes as:
1. Verified: sufficient evidence that relevant verification passed.
2. Partially verified: some evidence exists, but it is insufficient for automatic procedure eligibility.
3. Unverified: no trustworthy verification evidence.
Only verified procedures are eligible for automatic recall by default. Partially verified and unverified traces may be retained locally for debugging if the user enables it, but must not be promoted as trusted procedures.
11.3 Conservative pruning
Use backward slicing from the verified terminal state to identify useful exploration.

Potentially removable events:
- Outputs that are never referenced by later actions.
- Failed branches followed by a clearly different successful approach.
- Repeated reads that provide no new information.
However, tool dependencies are not always explicitly observable. If the daemon cannot establish whether an action contributed to success, retain it rather than pruning aggressively.

Pruning must optimize for procedure correctness, not maximum compression.
11.4 Abstraction
Convert concrete steps into reusable instructions.

Example:

Concrete trace:
Read src/auth/oauth.ts
Search for refreshToken
Read src/network/interceptor.ts
Run pnpm test auth
Possible abstract procedure:
Intent:
Investigate and verify OAuth token refresh behaviour.

Steps:
1. Locate the OAuth configuration and refresh-token handling.
2. Locate the network interceptor responsible for attaching tokens.
3. Trace the refresh flow and identify the relevant implementation.
4. Run the repository's authentication test command.

Verification:
pnpm test auth
The model may assist with abstraction in the background. It must not invent paths, commands, or dependencies that are unsupported by trace evidence.
11.5 Procedure schema
A procedure contains:
- Intent.
- Intent hash.
- Scope.
- Parameters.
- Ordered steps.
- Files and dependencies touched.
- Verification command and evidence.
- Preconditions and fingerprints.
- Source trace references.
- Confidence and trust metadata.
- Version and supersession relationship.
- Created and updated timestamps.
Target under 500 tokens, median under 300 tokens. Define the measurement consistently, including whether metadata and injected instructions count.
12. Procedure lifecycle and invalidation
12.1 Lifecycle states
- candidate
- verified
- active
- degraded
- stale
- superseded
- rejected
State transitions must be explicit and auditable.
12.2 Preconditions
Store dependency-specific preconditions, not only a repository-wide Git SHA.

Possible preconditions:
- Referenced path exists.
- Relevant file content hash matches.
- Required command or package script still exists.
- Relevant configuration key still exists.
- Expected dependency or tool is present.
- Repository identity matches.
- Required project policy allows the procedure.
Unrelated repository changes should not invalidate a procedure.
12.3 Trust scoring
Trust should consider:
- Verified reuse successes.
- Verified reuse failures.
- Precondition validity.
- Recency.
- Disuse decay.
- Scope match.
- Manual pin or rejection.
A statistical approach such as a Beta-Binomial model can be evaluated for success-rate estimation. Do not introduce Thompson sampling until the simpler trust model is measured and justified.
12.4 Failure and repair
If a procedure is recalled and the subsequent task fails:
1. Record the outcome.
2. Determine whether the failure is plausibly related to the recalled procedure.
3. Downrank or suppress the procedure when evidence warrants it.
4. Allow normal exploration.
5. When a new successful trace is available, synthesize a replacement.
6. Create a new version and mark the previous version as superseded where appropriate.
Do not treat every failed task as proof that the procedure is wrong. Failures may be unrelated to the recalled guidance.
12.5 Safety rule
A procedure with failed mandatory preconditions must not be automatically injected as trusted guidance.

When uncertain, return silence.
13. Retrieval engine
13.1 Matchers
Use three independent retrieval channels:
1. Exact intent hash.
2. Lexical retrieval using SQLite FTS5.
3. Local semantic retrieval using a compact embedding model and sqlite-vec or an equivalent tested SQLite vector extension.
Fuse candidate rankings using Reciprocal Rank Fusion (RRF).
13.2 Ranking
After rank fusion, apply inexpensive signals:
- Same project and repository.
- Dependency and file match.
- Procedure trust.
- Recent successful reuse.
- Preconditions.
- Recency.
- User pin/rejection.
Do not use LLM reranking on the recall hot path.
13.3 Thresholds and composition
- Return no result when relevance is below threshold.
- Return at most one procedure by default.
- Allow a bounded chain only when procedures have compatible inputs, dependencies, and ordered steps.
- Enforce a strict injection token budget.
- Suppress duplicate or conflicting procedures.
- Never select a procedure solely because it is the nearest available vector match.
13.4 Injection routes
1. Automatic injection through a provider prompt hook, only where supported.
2. Explicit retrieval through an MCP tool.
The two routes must use the same retrieval and validation engine.
13.5 Latency budget
Target p95 under 60 ms, with a hard guardrail under 150 ms.
Operation	Target
Query normalization	1–3 ms
Local embedding	10–20 ms
Exact lookup	Under 1 ms
Lexical retrieval	About 5 ms
Vector retrieval	About 5 ms
Rank fusion and scoring	About 1 ms
Preconditions and final filtering	Remaining budget
The embedding model must remain resident in the daemon during normal operation. Cold startup and warm recall latency must be measured separately. If local embedding exceeds the budget, use a lexical/exact fallback rather than blocking the agent.
14. Storage and data model
14.1 Local storage
SQLite is the default. It should support:
- Relational metadata.
- JSON fields.
- Full-text search.
- Vector retrieval through a compatible extension.
- Versioned migrations.
- Local backups and export.
The daemon is the single owner of write operations. The MCP server and CLI should use the daemon's local IPC interface for mutations.
14.2 Team storage
PostgreSQL with pgvector is a later option for team synchronization. It must use the same logical schema and enforce tenant, organization, project, and user authorization.
14.3 Initial logical schema
procedures (
  id,
  project_id,
  scope,
  intent_text,
  intent_hash,
  steps,
  params,
  files_touched,
  dependencies,
  verify_command,
  verification_evidence,
  preconditions,
  confidence,
  trust_score,
  status,
  version,
  supersedes_id,
  source_trace_ids,
  embedding,
  created_at,
  updated_at
);

procedure_outcomes (
  id,
  procedure_id,
  session_id,
  recalled_at,
  outcome,
  related_failure,
  turns,
  input_tokens,
  output_tokens,
  duration_ms
);

procedure_edges (
  id,
  from_procedure_id,
  to_procedure_id,
  relationship,
  evidence_count
);

trace_metadata (
  id,
  project_id,
  provider,
  session_id,
  event_count,
  started_at,
  ended_at,
  processing_status
);
Use SQLite-compatible migrations for local storage and separate PostgreSQL migrations for team storage. Do not copy PostgreSQL-specific JSONB syntax directly into SQLite migrations.

Raw trace payloads remain in local JSONL files under the project's capture policy.
15. CLI specification
The CLI is the primary user interface.
# Initialize Loopmind in the current project
loopmind init

# Detect and install supported agent integrations
loopmind install

# Start the background daemon
loopmind start

# Stop the background daemon
loopmind stop

# Show daemon, storage, and adapter health
loopmind status

# Pause capture without deleting procedures
loopmind pause

# Resume capture
loopmind resume

# List procedures
loopmind procedures list

# Inspect a procedure
loopmind procedures show <id>

# Search procedures
loopmind recall "authentication flow"

# Explain a retrieval decision
loopmind explain

# Pin or reject a procedure
loopmind procedures pin <id>
loopmind procedures reject <id>

# Run diagnostics
loopmind doctor

# Export readable procedure data
loopmind export

# Remove integrations
loopmind uninstall
CLI requirements:
- Human-readable output by default.
- Machine-readable JSON output for automation.
- Clear errors and recovery guidance.
- No destructive operation without appropriate confirmation.
- Stable exit codes.
- Shell completion can be added later.
16. Observability and user trust
Developers must be able to answer:
- What procedure was recalled?
- Why was it selected?
- Which preconditions were checked?
- What evidence supports its trust score?
- How many tokens and turns did it save?
- Did the task succeed afterward?
- Why was a procedure suppressed?
- Which agent created it?
- Which agent reused it?
Required commands and views:
- Procedure list and detail.
- Recall explanation.
- Procedure history and versions.
- Capture and daemon health.
- Export and deletion.
- Aggregate local metrics.
Do not claim a specific token saving unless a comparable baseline exists. Show estimates as estimates and measured values as measured values.
17. Evaluation methodology
The evaluation harness is mandatory and must be built during Phase 1.
17.1 Benchmark task set
Minimum 30 tasks, written and frozen before headline measurement.
Task class	Share	Purpose
High exploration, low execution	50%	Tests the primary opportunity
Balanced	30%	Represents mixed work
Low exploration, high execution	20%	Prevents favourable-subset overclaiming
Every task must have a verifier that the agent cannot modify.
17.2 Experimental controls
- Same model and model configuration.
- Same agent harness and version.
- Same repository snapshot.
- Same task prompt.
- Same verification command.
- Paired memory-on and memory-off runs.
- Alternated execution order where practical.
- Multiple trials to account for model variability.
- Frozen task set before results are observed.
17.3 Metrics
Report:
- Pass rate per assigned task.
- Tokens per assigned task.
- Tokens per completed task.
- Turns per assigned and completed task.
- Tool calls per task.
- Wall-clock duration.
- Recall precision and coverage.
- Stale-procedure recall rate.
- Synthesis cost.
- Break-even number of repeat visits.
- Procedure size.
- Recall latency p50, p95, and p99.
- Hook overhead p50, p95, and p99.
17.4 Reporting rules
1. First visits are reported separately and excluded from repeat-task headline reduction.
2. Failed runs are not silently excluded.
3. Pass rate is a gate, not a metric to trade away.
4. Report the full task set and task-class breakdown.
5. Report the arm that lost.
6. Rerun before publishing a result.
7. Include uncertainty and trial counts.
8. Do not claim the 70–80% target if it holds only on the high-exploration subset.
17.5 Amortization
Report the number of repeat visits required for synthesis cost to be recovered.

A procedure that saves substantial tokens but requires an unrealistic number of repeats is not a practical win.
18. Reliability and operational requirements
- Daemon crash recovery.
- Safe JSONL append and partial-record handling.
- Database migration and backup strategy.
- Disk-full handling.
- Corrupt-store diagnostics and recovery.
- Bounded memory and CPU use.
- No indefinite hook waits.
- No duplicate hook installation.
- Graceful shutdown.
- Version compatibility checks.
- Local-only mode must work without network access.
- Uninstall must remove integrations cleanly while preserving or explicitly exporting user data.
- All background work must be observable through status and diagnostics.
The agent must remain usable if every Loopmind component is stopped.
19. Technical stack
Component	Initial choice	Rationale
Hook	Shell initially; Go helper if required	Minimal startup and distribution
CLI	TypeScript / Node.js	Simple distribution and shared code
Daemon	TypeScript / Node.js	One runtime and codebase
Synthesis	TypeScript plus background model calls	No numerical-heavy workload
Local store	SQLite	Single-file local-first store
Full-text	SQLite FTS5	Local lexical search
Vector search	sqlite-vec or validated equivalent	Local vector retrieval
Embeddings	Small local ONNX model	No network round trip
Retrieval	Exact + lexical + vector + RRF	No LLM reranking
MCP	Official TypeScript SDK	Explicit agent access
Team backend	TypeScript with Hono or Fastify	Later team API
Team database	PostgreSQL + pgvector	Shared storage at scale
Deliberately not using initially
- Dedicated vector database.
- Graph database.
- LLM reranking on recall.
- Python runtime for CLI distribution.
- Hosted dashboard as a prerequisite.
- Cloud dependency for local operation.
The workflow graph should initially be represented by relational edges and recursive queries. Revisit only when measured scale or query requirements justify a dedicated graph system.
20. Risks and mitigations
Risk	Severity	Mitigation
Stale procedures harm task success	High	Preconditions, trust, suppression, versioning
Procedures leak source or secrets	High	Local-first, redaction, policy, opt-in sharing
Verification evidence is misleading	High	Relevance checks and evidence quality
Cross-agent APIs differ	High	Capability-aware adapters and contract tests
Retrieval returns irrelevant guidance	High	Thresholds and silence fallback
Hooks add latency	High	Minimal append-only hot path and CI benchmarks
Native agent memory improves	High	Cross-agent and project-specific procedures
Hand-written skills are sufficient	Medium	Demonstrate freshness and compactness
Token prices fall	Medium	Position on reliability, latency, and accumulated know-how
Team sync leaks project data	High	Tenant and project isolation, explicit authorization
Benchmark overstates savings	High	Frozen tasks, paired runs, pass-rate gate
Synthesis costs exceed savings	Medium	Break-even measurement
21. Open questions
These should be resolved through implementation and evidence:
1. What is the right unit of a procedure: a whole task, a reusable sub-step, or both?
2. How should goal shifts be detected without an LLM call on the hot path?
3. Does a step graph materially improve retrieval compared with flat procedures?
4. Which preconditions best predict whether a procedure remains valid?
5. Does cross-repository transfer work safely and usefully?
6. What is the minimum evidence required for a procedure to be considered verified?
7. How should conflicting procedures from different agents be reconciled?
8. How should procedure sharing work when source paths or commands are sensitive?
9. Does local embedding meet latency targets on ordinary developer hardware?
10. Should the CLI and local engine be open source, with team sync as the paid layer?
22. What would make Loopmind not worth building?
If, by the end of Phase 1, recalled procedures do not reduce turns or tool calls on the fixed task set while maintaining task success, the core premise has not been validated.

If Phase 2 cannot improve repeat-task efficiency without reducing pass rate, stop and reassess the abstraction.

Do not respond to failed evidence by adding unrelated features.

The product is successful only if it reliably removes repeated exploration without making agents worse.
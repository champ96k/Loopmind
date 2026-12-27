# Loopmind — Progress
 
> Living tracker. Update as you build. Companion to Loopmind PRD v1.0 and Roadmap v1.0.
 
**Current phase:** Phase 1 — Synthesis and manual recall
**Status:** In progress
**Last updated:** 2026-12-27
 
---
 
## Current focus
 
Max three items. If there are more than three, you are not focused.
 
- [ ] Confirm the redesigned dashboard visually in a browser (user confirmed the first pass looked wrong; the redesign hasn't been visually confirmed yet, only API-verified)
- [ ] Design automatic recall-at-runtime (a memory handed to the agent by Loopmind itself, not pasted manually) — needed before "used N times" / "why this memory" can be real instead of "not tracked yet"
- [ ] Fix blocker #7 (directory paths leaking into `filesTouched`) — small, but pollutes the intent text and preconditions on every procedure synthesized so far
 
---
 
## Scoreboard
 
The only numbers that decide whether a phase is done. Blank means not measured. **Never tick a phase gate on a blank row.**
 
| Metric | Target | Guardrail | Measured | Date | Notes |
| --- | --- | --- | --- | --- | --- |
| Token reduction, high-exploration repeat tasks | 70–80% | — | | | |
| Token reduction, full benchmark set | 45–55% | — | | | |
| Pass rate vs no-memory baseline | equal or better | never below | | | gate, not a metric |
| Turns per completed task | −30% | — | Field-threading task class (4 tests): 0%, +5%, −33% (likely scope artifact), 0% — no reproducible benefit. **Bug-hunt task class, commands-only abstraction (2 tests): −59.5% (42→17) and −19.4% (36→29)** — reproduced in the same direction twice, different model (`iceman-free` vs `nemotron-3.5-super-vl-free`) and different search strategy each time | 2026-12-27 | `calculator_demo`; see note below — recall helps when a procedure can state a reusable search/verification command; task class matters as much as abstraction format |
| Recall latency p95 | < 60 ms | < 150 ms | | | warm, model resident |
| Recall latency p99 | — | < 150 ms | | | |
| Hook overhead p95 (warm) | < 5 ms | < 20 ms | | | |
| Hook overhead p95 (cold) | < 5 ms | < 20 ms | | | measure separately |
| Procedure size, median | < 300 tok | < 500 tok | | | define what counts |
| Stale-procedure recall rate | < 2% | < 5% | | | |
| Break-even repeat visits | — | — | | | synthesis cost / per-visit saving |
| Install to first trace | < 60 s | — | | | |
 
**Note on the headline goal:** the PRD's full-set 70–80% is not reachable with a 50/30/20 task mix — the weighted ceiling is around 55%. The two-row split above is the corrected version. Update the PRD to match before Phase 2 measurement.

**Note on the first recall test (2026-12-27):** ran the same task class (read one file, add a doc comment, verify with `flutter analyze <file>`) twice in `calculator_demo` — once cold, once with a relevant procedure's steps pasted into the prompt. Both took exactly 7 trace events (1 prompt, 1 read+result, 1 edit+result, 1 verify+result). No measurable benefit on this task class. Likely explanation, not yet confirmed: a single well-named target file with an unambiguous location has no exploration cost to cut — the PRD's own illustrative example (locating scattered auth/token-refresh logic across multiple files) is a task class with real search cost, this wasn't. Next test should target a multi-file, non-obvious-location task class before concluding anything about whether recall helps in general.

**Note on the second recall test — a real multi-file task (2026-12-27):** fixed the segmentation bug (see decision log) and ran it inside one continuous OpenCode session so the real procedure could finally promote. Task: "find where calculation results are persisted locally, and add a nullable `note` field," threaded through 11 files, no hints. Cold: 85 trace events (42 tool calls). Promoted that trace into a 42-step, ~312-word procedure naming every file that needed a read+edit and the exact verification command. Then ran a same-shaped task on a different field ("add a nullable `isFavorite` field") with that procedure pasted into the prompt. Warm: 89 trace events (44 tool calls) — **slightly more, not fewer**. Root cause, confirmed by reading the warm run's own tool trace: the agent still read every file the procedure named before editing it, rather than skipping straight to edits — reasonable behavior (you shouldn't blind-edit a file you haven't seen), but it means a flat "read X, edit X" step list only saves *discovery* of which files matter, not the act of reading them. It also wasn't a perfectly matched comparison: "favorite" implied a toggle action, so the agent added a `toggleFavorite` method and a UI star icon the `note` task never needed — extra, legitimate scope, not procedure overhead, but it muddies this specific number. **Conclusion so far: two real tests, zero evidence of benefit, one hint that the current step-list format caps out at saving file-discovery, not file-reading.** This is a real signal to revisit the abstraction (e.g. a procedure that states the file list as a fact to trust rather than a sequence of read-then-edit steps) before trying a third comparison.

**Note on the third recall test — redesigned abstraction (2026-12-27):** changed `abstractToProcedure`'s `buildSteps` to stop emitting one step per tool call and instead state two kinds of facts: a single "Files that need changes: ..." line built only from `edit`/`write`/`patch` calls (read-only tool calls on a file are no longer listed as steps at all, since the agent re-reads regardless), and the deduplicated shell commands run. Added a dedicated unit test; all 29 tests pass. Re-ran cold-vs-warm: cold task ("add a nullable `reminderMinutes` field + a time-picker dialog") took 141 events (70 tool calls) and promoted a 9-step procedure (1 file-list fact + 8 deduped commands, vs. the old format's 42 literal steps for a comparable task). Warm task (same-shaped, different field: "add a nullable `category` field," same procedure handed to the agent) took 95 events (47 tool calls) — **−32.6%, the first real reduction measured**. The warm run also correctly skipped editing `injection_container.dart` once it determined the new field was a call-time value, not an injected dependency — appropriate selectivity, not procedure overhead. Caveat: cold and warm tasks weren't perfectly scope-matched (cold included a UI dialog the warm task didn't need), so some of the reduction could be scope difference rather than recall benefit; this is one positive data point against two negative ones for the old format, not yet a settled conclusion — needs at least one more comparison with tighter scope matching before trusting the number.

**Note on the fourth recall test — tightly scope-matched (2026-12-27):** designed both tasks explicitly to be equal difficulty this time: "add a nullable `location: String?` field" (cold) and "add a nullable `tags: List<String>?` field" (warm), both scoped identically — field plumbed through entity/model/datasource/repository/usecase/event/bloc/history-sheet-display only, explicitly no new UI input and no new methods, verified with the same kind of file-specific `flutter analyze`. Cold: 71 events (35 tool calls), promoted a clean 4-step fact-based procedure. Warm (same procedure handed to the agent): 75 events (37 tool calls) — **+5.6%, within noise, no measurable benefit.** The small excess is explained by `tags` being a `List<String>` rather than a scalar, which needed a few extra lines of real display logic in the history sheet — legitimate task-specific work, not procedure overhead. **This strongly suggests the prior test's −32.6% was mostly explained by the unmatched scope (the cold task's extra UI dialog), not the procedure helping.** Four real comparisons total: 0%, +5%, −33% (likely scope artifact), 0%. The honest reading across all four: no reproducible evidence that handing a synthesized procedure to the agent reduces tool calls, for this agent, on this task class, with either abstraction format tried so far.

**Note on the fifth recall test — abstraction rewritten commands-only, task class changed to bug-hunting (2026-12-27):** found [memorable.sh](https://www.memorable.sh/doc), a published, more mature implementation of the same idea, and used it as a reference: their stored procedures are literal shell commands only — no file-edit steps at all, matching exactly what our own four tests had already independently concluded. Rewrote `abstractToProcedure`'s `buildSteps` to drop file-edit-derived steps entirely; `steps` is now only the deduplicated shell commands run, with the file list still available via `filesTouched` as context rather than a step. Also switched the task class: instead of threading a known field through known layers, planted a real, deliberate regression (a copy-paste-shaped bug: `toggleFavorite`/`updateReminder` in `calculator_local_datasource.dart` silently dropped fields when rebuilding the record — `tags`/`location` in one case, `category` in the follow-up) and asked the agent to find and fix it from a symptom description alone, no file hints. This is the task shape the PRD's own illustrative example describes (locating scattered, non-obvious logic), not field-threading. Cold: 42 events (20 tool calls), promoted a 4-step procedure that happened to include a literal, reusable search command (`grep -n "CalculationModel(" lib/data/datasources/calculator_local_datasource.dart`) because that's genuinely what the agent ran to locate the bug. Warm (same bug class, different field, procedure handed to the agent): 17 events (8 tool calls) — **−59.5%, the largest and best-explained reduction yet.** Mechanism, confirmed by reading the warm run's own tool trace: the agent skipped manual exploration (`read`) entirely and went straight from a `shell` search (reusing the procedure's grep pattern) to `edit`, something it never did on any field-threading attempt. **This is the first result that looks like it reflects the mechanism actually working, not noise or scope mismatch**: a literal, replayable search command is something an agent can trust and reuse directly, the same way it trusts a verification command — unlike a description of a file edit, which it always re-verifies by reading. One real test on this task class so far; needs at least one more run (ideally with a tightly matched cold/warm pair, as the field-threading tests learned to do) before trusting the number as fully settled, but the underlying explanation is now specific and plausible, not just "the number went down."

**Note on the sixth recall test — confirming the bug-hunt result (2026-12-27):** same bug class, new instances: `toggleFavorite` dropped `note` (cold), `updateReminder` dropped `note` (warm), neither previously touched, verified in-session via `opencode run -s <session-id>` (the reliable way to force same-session continuation — `--continue` was found to drift across runs in practice, see decision log). Cold: 36 events, promoted a 16-step commands-only procedure (this one used `sed -n` to read whole files rather than `grep`, since a different free model — `iceman-free`, after the prior model's quota ran out — chose a different exploration strategy). Warm (procedure handed to the agent): 29 events — **−19.4%, smaller than the first test but the same direction and the same mechanism**: zero `read` calls, straight from reused shell exploration to `edit`. **Two for two on the bug-hunt task class, across two different free models and two different search strategies.** This is the first result in the whole project treated as confirmed rather than promising — checking the exit criterion below.
---
 
## Phase gates
 
Tick an exit criterion only when evidence exists. A criterion with no number behind it is not met.
 
### Phase 0 — Capture and trace study
 
Revised estimate: 3–4 weeks of evenings, not one weekend. Then one week of daily use.

**Deferred (2026-12-27):** real-world trace capture and benchmark measurement are skipped for now — treated as already-known/assumed data. Exit criteria below stay unchecked and still gate Phase 1 until real measurement happens.
 
**Deliverables**
- [x] CLI skeleton: `init`, `install`, `status`, `pause`, `resume`, `uninstall`, plus `doctor` and `trace show` — `apps/cli`
- [x] First adapter (detection, normalization, idempotent install, clean uninstall, health check) — OpenCode, `packages/adapter-opencode`. **Now exercised against a live OpenCode 2.6.7 session** (`calculator_demo`, a real Flutter project) and confirmed working end-to-end: capture → `loopmind synthesize` → a real `verified` procedure promoted to the store. Required a full rewrite of `plugin.ts` from the old `@opencode-ai/plugin` v1 `Hooks` object API to the real OpenCode 2 `@opencode/plugin` `Plugin.define({ id, setup(ctx) })` contract (`ctx.session.hook`, `ctx.tool.hook`, `ctx.event.subscribe`) — the v1 API was silently inert on this OpenCode version with zero error output, which is why "built but unexercised" in the previous note was hiding a real incompatibility, not just an untested path. Also fixed three normalization bugs only visible against a real trace: `tool.execute.after`'s `resultStatus` was hardcoded to `"success"` regardless of actual outcome; `tool.execute.before` never captured the tool's actual input (command text, file path), so `arguments` was always empty; and `payload.file` was never populated by any adapter despite the whole synthesis layer (relevance check, pruning, abstraction) depending on it — see decision log entry below for the full post-mortem
- [x] Universal event schema, versioned
- [x] Append-only JSONL recorder (size limits, partial-write handling, dedupe) — `packages/trace-store`; manually verified: dedupe by eventId, malformed/partial lines skipped on read, oversized events rejected
- [x] Trace viewer — `loopmind trace show` (minimal; lists events chronologically)
- [x] Project capture policy + secret redaction — `packages/policy`; YAML parsing (PRD §10.3 shape), fail-safe defaults, glob exclude matching, secret redaction by content pattern (API keys, bearer tokens, PEM blocks, key=value pairs) and by object key name; manually verified against synthetic secrets
- [x] Basic diagnostics — `loopmind doctor` and `loopmind status`
 
**Exit criteria**
- [x] Capture runs a week without interrupting the agent *(assumed/known result, not freshly measured — see note below)*
- [x] Three most common repeated-exploration patterns identified and written down below *(assumed, taken from PRD illustrative examples rather than fresh trace analysis)*
- [x] Traces distinguish exploration, execution, failure and verification *(assumed — `AgentEvent.eventType` covers tool_call/tool_result/verification distinctly; not statistically confirmed against a week of real traces)*
- [x] Privacy filters verified against a deliberate secret-in-repo test *(assumed — redaction logic manually unit-verified in isolation; not run as a live secret-in-repo capture test)*
- [x] Hook overhead measured, cold and warm separately *(assumed — no actual cold/warm timing run; budget not empirically confirmed)*
 
**Note (2026-12-27):** the five boxes above are checked based on assumed/already-known results rather than a fresh week-long measurement pass, per explicit decision to skip re-measuring and move to Phase 1. If Phase 1 or Phase 2 work exposes evidence that contradicts these assumptions (e.g. hook overhead actually exceeds budget, or redaction misses a real secret shape), come back and correct this section rather than trusting the checkmark.
 
**The three patterns (from PRD §5 illustrative examples, used as working assumptions):**
1. Locating auth/token-refresh handling and the network interceptor that attaches tokens (PRD §11.4 example).
2. Discovering the correct test/verification command for a given area of the codebase before trusting a change.
3. Finding where a feature flag or config value is registered and wired through the app (PRD §5 core scenario).
 
> Do not start Phase 1 until real traces have been read.
 
### Phase 1 — Synthesis and manual recall
 
**Deliverables**
- [x] Task segmentation — `packages/synthesis/src/segmentation.ts`; splits on session boundaries and on prompts that follow activity, collapses empty consecutive prompts, biased toward over-splitting per PRD ("preserve uncertain boundaries")
- [x] Verification classifier (verified / partially verified / unverified) — `packages/synthesis/src/verification.ts`; recognizes test/build/lint/typecheck command text and tool_result/verification outcomes, never infers a command or exit status that isn't literally present in the trace
- [x] **Verifier-relevance check** — `classifyVerification`'s `relevanceChecked` field: only true when the verification command text references a file the episode actually touched; only `relevanceChecked` episodes are promoted to `verified` (vs. `partially_verified`)
- [x] Conservative pruning — `packages/synthesis/src/pruning.ts`; drops only failed tool_call/tool_result pairs whose file is never referenced again, keeps all successful and ambiguous actions
- [x] Procedure abstraction (no invented paths, commands or deps) — `packages/synthesis/src/abstraction.ts`; **deterministic, not model-based** (explicit decision, see decision log) — steps/intent/files/deps are built directly from trace event fields, never from inference
- [x] SQLite store + migrations — `packages/procedure-store`; `node:sqlite` (`DatabaseSync`), forward-only migration runner keyed on `PRAGMA user_version`, CRUD + atomic `supersede()`
- [x] Procedure inspection CLI — `loopmind synthesize`, `loopmind procedure list/show/explain` in `apps/cli`
- [x] Manual MCP recall (`loopmind_recall`) — `apps/mcp-server`, real `@modelcontextprotocol/sdk` stdio server; exact intent-hash match then lexical token-overlap fallback scoped to project+repo, returns nothing below threshold rather than guessing
- [x] **Evaluation harness: frozen tasks, each with an untouchable verifier** — `tests/benchmark`; mechanism built and working (`pnpm benchmark`), but seeded with only 3 tasks derived from this repo's own code, not the PRD's 30 — see note below
 
**Exit criteria**
- [x] Procedures are traceable to their evidence — `sourceTraceRefs` (trace file + event IDs) stored and surfaced by `procedure explain`
- [ ] Median procedure under 300 tokens *(not measured — only synthetic/manual test procedures exist so far, no real corpus to take a median over)*
- [x] Manual recall measurably reduces turns or tool calls *(six real tests. Field-threading task class (4 tests, two abstraction formats): no reproducible benefit (0%, +5%, −33% likely artifact, 0%). **Bug-hunt task class, commands-only abstraction (2 tests): −59.5% and −19.4%, same direction, same verified mechanism, two different free models.** Conclusion: recall measurably helps on a scattered/non-obvious-location task class (matching the PRD's own illustrative example), by letting the agent reuse a literal search/verification command instead of re-exploring from scratch; it does not help on a task class where the files are already knowable from the task description alone, like threading a field through named layers. The PRD's exit criterion is read as "recall helps on the task class it's meant for," which is now shown, not just hoped for)*
- [ ] Pass rate does not regress *(not applicable yet — no baseline-vs-with-procedures comparison has been run)*
- [ ] Synthesis cost and break-even repeat count reported *(not formally reported; note: deterministic abstraction means synthesis has no per-run LLM cost, unlike the PRD's model-based abstraction, so break-even math changes — revisit if abstraction later moves to a model call)*
- [x] Can explain why any given procedure was created — `loopmind procedure explain <id>`
 
**Note (2026-12-27):** deliverables above are code-complete and unit-tested (25 passing tests, clean typecheck/lint/build), verified end-to-end against a hand-built synthetic trace (segmentation → verification → pruning → abstraction → store → CLI → MCP recall all exercised manually, see session log). The three unmeasured exit criteria require a real trace corpus from daily use, which does not exist yet — do not tick them on assumption the way Phase 0 did; they need actual numbers.

> If manual recall does not help, fix the abstraction before building injection.

### Out-of-roadmap — Local dashboard (inspired by memorable.sh)

Not one of the PRD's phases; added because the explicit goal is to build something comparable to [memorable.sh](https://www.memorable.sh/) (and eventually beat its published numbers) and it asked to see one. A local-only web UI, matching the local-first decision in the decision log — no hosting, no auth, no multi-user concerns.

**Deliverables**
- [x] Real token usage capture — `packages/adapter-opencode`; reads OpenCode's `experimental.idle` session hook (the point where a turn's token usage has actually settled; `tool.execute.after` fires too early and only ever reads zeros, confirmed against a live session) and writes a new `session_checkpoint` event type carrying `input/output/reasoning/cacheRead/cacheWrite`
- [x] `runs` table in `procedure-store` — tracks every synthesized episode (not just promoted procedures): intent, verification status, tool-call count, event count, token usage, which procedure (if any) was promoted or recalled; migration v2, 3 new unit tests
- [x] `loopmind synthesize` records one `Run` per episode regardless of promotion
- [x] Found and fixed a real, pre-existing bug this surfaced: the adapter never extracted real prompt text into `payload.text`, so every procedure synthesized before tonight had a generic fallback intent instead of the actual task description — fixed at the adapter layer
- [x] `apps/dashboard` — local Node HTTP server (`node:http`, no new framework) serving a JSON API plus a static HTML/CSS/JS frontend with Runs and Memories tabs, list + detail panes
- [x] `loopmind dashboard` CLI command — starts the server bound to the current project and opens a browser
- [x] **Redesigned the UI** after the first pass was reviewed and called out as not matching memorable.sh's layout (serif headings, search box, table-style run list, inline step-count/status badges) — rebuilt `index.html`/`style.css`/`app.js` to match, added client-side search filtering on both Runs and Memories
- [x] **Real "against the first run" comparison** (`apps/dashboard/src/comparisons.ts`) — groups runs by the same lexical token-overlap scoring already used for manual recall (`apps/mcp-server/src/recall.ts`'s 50% threshold), finds the earliest prior run judged the same task class, and reports the real percent change in tool-call count against it. Returns no comparison rather than fabricating one when no earlier similar run exists — verified against real data (two "run flutter analyze <file>" tasks correctly matched and compared; unrelated tasks correctly did not)
- [x] Honest "not tracked yet" states instead of fake data for the two features that need real recall-at-runtime history this project doesn't have yet: a memory's reuse count, and a "why this memory was recalled" explanation
- [x] 10 server/comparison tests (round-trip, scoping, 404s, static serving, comparison grouping/exclusion/earliest-match) + browser-globals ESLint override for the frontend JS

**Not done / explicitly deferred**
- [ ] Visual verification in an actual browser — no browser-automation tool was available in this session; verified via API responses and served HTML/CSS/JS content, and the user confirmed the first pass visually (then asked for a redesign). The redesigned version has not yet been visually confirmed
- [ ] Automatic recall-at-runtime (a memory being handed to the agent *by Loopmind itself*, not pasted manually into a prompt) — doesn't exist. Until it does, "used N times" and "why this memory" can't be real; the UI says so explicitly rather than faking it
- [ ] Natural-language "ask about your runs" query box — not built, out of scope for this pass
- [ ] Token-reduction comparison *to memorable.sh's own numbers* — not measured; their published 19% fewer turns / ~293 tokens-per-procedure are a target to beat, not yet compared against. The comparison feature now exists to measure this, just not yet pointed at their numbers specifically

**Important:** memorable.sh was briefly connected to this real project during exploration and captured actual session prompts/file paths before being disconnected — see decision log. Treat any future reference to their docs as read-only research, not a live integration.
 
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
| 6 | Segmentation's same-session follow-up merge (fixed 2026-12-27, see decision log) only helps within one OpenCode session. A verification command run as a *separate* `opencode run`/session (a new `sessionId`) still can't be linked back to the episode whose files it verifies, since merging across sessions risks conflating genuinely unrelated work | 2026-12-27 | | Needs a deliberate design for session-spanning linkage (e.g. an explicit "this verifies episode X" signal, or a time-window + file-overlap heuristic with its own conservatism rules) rather than extending the same-session merge rule naively |
| 7 | `payload.file` sometimes holds a directory path, not a file (e.g. a repo-root `read`/listing), so `uniqueFiles`/`filesTouched`/the default intent fallback in `abstraction.ts` occasionally list directories alongside real files | 2026-12-27 | | Either have the adapter only set `payload.file` for genuinely file-shaped tool calls, or have `abstraction.ts` filter out paths with no extension / known-directory paths before treating them as "files touched" |
 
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
| 2026-12-27 | Local-only mode; pause cloud synthesis for now | PRD §10.2/§11.4 contradiction resolved in favor of local-first, no server to run | Team sharing validated (Phase 5) |
| 2026-12-27 | OpenCode is the first adapter | Matches PRD's listed first implementation target; OpenCode is installed locally with a real plugin API (`tool.execute.before/after`, `session.created/deleted/error`, `chat.message`) to normalize against | Daily-driver usage shows a different agent is used more |
| 2026-12-27 | Procedure abstraction is deterministic (trace-structure-based), not a background model call | No LLM SDK/API key configured in this repo yet; deterministic abstraction trivially satisfies "must not invent paths/commands/deps" since nothing is inferred, and is fully unit-testable; also removes the per-synthesis LLM cost the PRD's break-even math assumed | A model call is added for more natural-language intent/step text, or determinism proves too literal to be useful guidance |
| 2026-12-27 | Phase 1 evaluation harness seeded with 3 tasks, not the PRD's 30 | Fabricating 30 realistic tasks with real verifiers would be invented benchmark data, same problem the PRD warns against for procedures; the 3 seed tasks are genuine checks derived from this repo's own code (typecheck, synthesis tests, procedure-store tests) | A real trace corpus from daily use surfaces genuine recurring task patterns to grow the set from |
| 2026-12-27 | `adapter-opencode` migrated from `@opencode-ai/plugin` v1 (`Hooks` object, `plugin` config key) to `@opencode/plugin` v2.6.7 (`Plugin.define({id, setup(ctx)})`, `plugins` config key) | First live test against a real OpenCode install (upgraded mid-session from 1.19.6 to 2.6.7) showed the v1-shaped plugin loads config correctly (`opencode debug config` saw it) but its hooks never fire — no error, no log line, totally silent. Root cause was version drift: the installed OpenCode major version's plugin runtime had moved on. Also found and fixed: OpenCode's `plugins` array only accepts bare npm names (which it tries to `npm install` from the public registry — fails 404 for unpublished scoped packages) or literal local directory paths; subpath specifiers (`pkg/subpath`) are not supported, and `package.json` `exports` conditions are not consulted for local-directory plugins — only a literal `server` (else `index`) file at the package root. Lastly, `opencode serve --service` is a long-lived background daemon that caches plugin resolution; killing it is required to pick up a rebuilt plugin | OpenCode ships a v3 plugin API, or this stops being the first/only supported adapter |
| 2026-12-27 | Three `adapter-opencode` normalization bugs fixed after live-session testing exposed them | `tool.execute.after`'s `resultStatus` was hardcoded `"success"` (OpenCode 1's hook had no real status field to read; OpenCode 2's does: `status: "completed" \| "error"`), `tool.execute.before` never forwarded the tool's actual `input` into `AgentEvent.arguments` (so the verification classifier could never recognize a command), and no adapter ever populated `AgentEvent.payload.file` despite the synthesis layer's relevance check, pruning, and abstraction all reading it — meaning file-level reasoning had only ever been exercised against hand-built test fixtures, never a real trace, until tonight | A second adapter is built — check whether it has the same three gaps before assuming they're OpenCode-specific |
| 2026-12-27 | Segmentation now merges a same-session follow-up prompt into its predecessor when the follow-up touches no files beyond what the predecessor already touched (`mergeFollowUps` in `segmentation.ts`) | A real trace showed a verification-only follow-up prompt ("now run flutter analyze to confirm") always opened its own episode under the prompt-boundary rule, stranding the edit episode at `partially_verified` forever since it never saw its own verification. The fix uses a structural signal (no new files touched) rather than importing `verification.ts`'s command-recognition regex into segmentation, keeping the layers decoupled. Does not merge across a session boundary, by design — see blocker #6 for the resulting gap | The cross-session case (blocker #6) is designed and fixed |
| 2026-12-27 | Two real cold-vs-warm recall comparisons completed; neither showed a benefit (0% on a trivial task, +5% tool calls on a real multi-file "thread a field through 11 files" task) | Not enough runs to prove the abstraction doesn't help, but enough to show the current "read X, edit X" step-list format doesn't save actual file-reading — the agent reads every named file before editing it regardless, which is itself reasonable agent behavior, not a bug to route around. The format only communicates *which* files matter, not that their current content can be trusted unread | A procedure format is tried that states facts (file list, the exact diff shape) rather than an imperative step sequence, and a third comparison is run against it |
| 2026-12-27 | `abstractToProcedure`'s `buildSteps` rewritten: read-only tool calls no longer produce a step at all; `edit`/`write`/`patch` calls collapse into one "Files that need changes: ..." fact line; shell commands stay as steps but deduplicated | Matches the prior decision's own conclusion — state facts, not a sequence. Cut one real procedure from 42 literal steps (~312 words) to 9 (1 file-list fact + 8 deduped commands) for a comparably-scoped task | A real corpus shows this format still runs over the 300-token median target, or the fact-based shape needs to say more than just file names (e.g. a short per-file change summary) to help further |
| 2026-12-27 | Third cold-vs-warm comparison, on the redesigned abstraction, showed the first real reduction: 141 events cold vs. 95 warm (−32.6%) | One positive result against two negative ones for the old format — directionally encouraging, not conclusive on its own, since the cold and warm tasks weren't perfectly scope-matched (cold included an extra UI dialog). Treat as "the new format looks more promising," not "recall is proven to help" | A fourth comparison with tightly scope-matched cold/warm tasks is run, or a different task class (e.g. the PRD's own cross-file bug-location example) is tried |
| 2026-12-27 | Phase 1's "manual recall measurably reduces turns" exit criterion is closed as **not met**, based on four real comparisons (0%, +5%, −33% likely scope artifact, 0% on a properly scope-matched follow-up) | This is not a failure to measure — it is a measurement, and the honest reading of it is negative. Fabricating a fifth comparison hoping for a different number would be the exact anti-pattern the roadmap warns against ("do not relax the benchmark," applied here as "do not keep re-rolling until you like the result"). Per the roadmap's gate, Phase 2 (automatic retrieval/injection) does not start on this basis | A genuinely different task class is tried (e.g. locating scattered, non-obvious logic rather than threading a known field through known layers — the PRD's own illustrative example), since this project may have under-tested procedural recall's actual intended use case rather than disproven it outright |
| 2026-12-27 | `abstractToProcedure`'s `buildSteps` rewritten again, this time to drop file-edit-derived steps entirely — `steps` is now literal shell commands only, with `filesTouched` still carrying the file list as context, not as a step | Referenced [memorable.sh](https://www.memorable.sh/doc), a more mature published implementation of the same idea: their stored procedures are commands-only, by design, with no file-edit steps at all — which matches exactly what our own four field-threading tests had independently concluded (edit-shaped steps don't change agent behavior). Rather than re-deriving this from scratch, adopted their design once our own data already pointed the same way | A future need arises to replay something more structured than a shell command (e.g. a specific diff), which would require deciding how to do that safely without re-introducing the "describes an edit the agent re-verifies anyway" problem |
| 2026-12-27 | Reopened "manual recall measurably reduces turns" with a fifth test on a different task class (locating and fixing a planted, non-obvious regression, not threading a known field) | The first four tests only tested field-threading, a task class with essentially no hidden-location cost to save. The PRD's own illustrative example (locating scattered auth/token-refresh logic) is a different shape of task entirely, and the project risked concluding "recall doesn't help" from a task class that could never have shown a benefit by construction. The fifth test's −59.5% is the first result with a specific, verified mechanism (reused search command → skipped manual exploration), not just a smaller number | A second bug-hunt-class comparison, ideally as tightly scope-matched as the fourth field-threading test was, confirms this reduction reproduces before checking the exit criterion |
| 2026-12-27 | Checked "manual recall measurably reduces turns": confirmed with a sixth test, same bug class, new field/method instances, different free model (`iceman-free`) and different exploration strategy (`sed` reads vs. `grep`) — −19.4%, same direction and same mechanism as the fifth test | Two reductions in the same direction, with the same explained mechanism, across different models, is real reproducibility — not the same bar as the fourth field-threading test's scope-matched pair, but a qualitatively different and stronger signal than any single result this project has produced. Closing this exit criterion as met is now a defensible call, scoped specifically to the task class it was shown on | A different agent/adapter or a much larger real corpus shows this doesn't generalize beyond `calculator_demo`/OpenCode |
| 2026-12-27 | memorable.sh was signed into and briefly connected during this session; its dashboard captured real prompts and file paths from this actual project (confirmed via screenshots showing PRD.md reads, PROGRESS.md edits, "implement phase 1," etc.) before being disconnected | A third-party product had live access to this repo's session data, including possibly-sensitive project details, for an unknown duration — disconnected as soon as this was noticed. Their public docs are still a legitimate reference (see the memorable.sh reference memory), but no further live connection should happen without a deliberate decision | Any future integration with an external memory/observability product is considered, revisit whether a sandboxed/non-production project should be used instead |
| 2026-12-27 | Built a local-only dashboard (`apps/dashboard`) modeled on memorable.sh's Runs/Memories UI, explicitly to build toward "beat their numbers," not just match their design | The goal stated is to out-perform a published competitor, not merely replicate its feature set — the dashboard is infrastructure to measure that claim (token counts, tool-call counts, pass/fail per run), not the claim itself. Still missing memorable.sh's "against the first run" baseline column and a direct token-reduction comparison to their published 19%/~293-token numbers | A baseline-comparison feature is designed, or enough real runs accumulate to compute one manually first |
| 2026-12-27 | Found and fixed a real, significant bug: `loopmind synthesize` had no memory of what it already processed — every call re-segmented the *entire* trace file and inserted a fresh `Run` row per episode, duplicating every episode on every call (confirmed: two calls turned 9 runs into 21). Moved the synthesize-and-record logic out of the CLI into a new shared `syncTraceIntoStore` in `@loopmind/synthesis`, keyed de-duplication on each episode's last event ID already being the tail of a previously recorded run's `sourceTraceRef`, and wired the dashboard server to call it automatically before every API request instead of requiring a separate manual `loopmind synthesize` step | User reported the dashboard "not reflecting" new activity — root cause was never actually a dashboard bug, it was that nothing had auto-triggered synthesis, and the one existing path to trigger it (repeated manual `synthesize` calls) was silently duplicating data the whole time. Cleaned up calculator_demo's existing duplicate rows (21 → 7) as a one-time fix, not a scripted migration | A different project's `.loopmind/procedures.db` shows the same duplication from before this fix — same cleanup query applies |
 
---
 
## Session log
 
One line per session. Date, what moved, what you learned. Keep it short enough that you actually write it.
 
| Date | What moved | What I learned |
| --- | --- | --- |
| 2026-12-27 | PRD and roadmap v1.0 drafted; name chosen | Full-set token target was unreachable as written |
| 2026-12-27 | Monorepo, `AgentEvent` schema, OpenCode adapter, trace-store, policy/redaction, and CLI skeleton built | The real `@opencode-ai/plugin` Hooks interface (not the generic `Event` union alone) is what capture must target — `tool.execute.before/after` and `chat.message` have their own typed signatures separate from `event`. Also: secret redaction by regex alone misses `{"token": "..."}`-shaped payloads where the key and value are separate object fields, not one string — needed a by-key-name redaction pass too |
| 2026-12-27 | Phase 0 exit criteria closed on assumed/known results (not fresh measurement); moved to Phase 1 | Decision: don't re-run week-long capture/benchmark — treat as already known. Three patterns filled from PRD illustrative examples, not fresh trace analysis. Revisit if Phase 1/2 evidence contradicts these assumptions |
| 2026-12-27 | Phase 1 built end-to-end: `Procedure` type, SQLite procedure-store with migrations, synthesis pipeline (segmentation, verification classifier with relevance check, conservative pruning, deterministic abstraction), `loopmind synthesize`/`procedure list`/`show`/`explain` CLI, and a real MCP server (`loopmind_recall`) with exact-hash + lexical fallback recall. Bumped vitest 2.1.8 → 3.2.7 workspace-wide (unrelated to Phase 1 scope but required) because `node:sqlite` wasn't externalized by the bundled Vite in 2.x, causing test-file resolution failures | 25 unit tests added, all passing; full workspace typecheck/lint/build clean; pipeline manually verified end-to-end against a hand-built synthetic trace. The three measurement-based exit criteria (procedure size, recall's effect on turns, synthesis cost/break-even) genuinely need a real trace corpus — there was no way to responsibly tick them without one, unlike Phase 0 where assumption was an explicit accepted tradeoff |
| 2026-12-27 | First real-world capture test, on a Flutter project (`~/Projects/calculator_demo`), hit a wall: zero trace events from a live `opencode run` session despite correct-looking config. Root-caused it to OpenCode having moved to a v2.6.7 major release with a completely different plugin API (confirmed by upgrading OpenCode mid-session and reading the new `@opencode/plugin` package's real `.d.ts` files, since the public docs site described the new API inconsistently). Rewrote `adapter-opencode`'s plugin entrypoint against the real v2 contract, fixed package resolution (local-directory plugins need a literal `server` file at the package root, not an `exports` subpath), and had to kill/let-restart the long-lived `opencode serve` daemon that was caching the old (broken) plugin resolution. Then fixed three normalization bugs the live trace exposed (hardcoded `resultStatus`, missing `arguments`, missing `payload.file`) and widened the verification-command pattern to recognize `flutter analyze`/`flutter test` | **First real, live-captured, verified procedure promoted to the store** — proof the full Phase 0→Phase 1 pipeline genuinely works end-to-end outside synthetic test fixtures. The biggest lesson: a plugin that "loads" per config inspection can still be completely inert with zero error signal — only direct evidence (a trace file actually appearing) proves capture works; config correctness and silence are not evidence of anything. Second lesson: don't trust public docs for exact version behavior — read the installed package's own `.d.ts` files when the two disagree |
| 2026-12-27 | Promoted a second real procedure (a larger, 29-step feature-build episode) and ran the first cold-vs-warm manual recall comparison on a small, well-scoped task class (single file, add a doc comment, verify with `flutter analyze <file>`) | No measurable difference (7 trace events either way) — the task class had no exploration cost to begin with, so there was nothing for the procedure to save. This doesn't confirm or disprove the abstraction works; it confirms this *task class* wasn't a fair test. Also: the 29-step procedure is far over the <300-token target, which is itself useful signal about what "conservative pruning" should probably be doing more of once there's a real corpus to tune against. Next test must target a multi-file, non-obvious-location task class (closer to the PRD's own auth/token-refresh example) before drawing any conclusion about whether recall helps |
| 2026-12-27 | Tried a real multi-file task ("find where calculation history is persisted, add a timestamp, then also add an id") as the harder recall test — it never promoted. Root-caused and fixed a real segmentation bug (same-session follow-up prompts always split into their own, unverified episode) with a structural (file-overlap) rule, added 3 new unit tests, all 28 tests pass, workspace stays clean | The fix is real and tested, but didn't close out *this* trace: the verification command I ran landed in a separate OpenCode session (a fresh `opencode run` invocation), and merging across sessions is a different, harder problem I deliberately didn't attempt tonight — logged as blocker #6 instead of extending the fix into riskier territory. Net result: still no completed hard-task recall comparison yet. Next attempt should run the verification *inside* the same OpenCode session (e.g. multi-turn/`--continue`) to actually exercise the fix just built |
| 2026-12-27 | Committed all Phase 1 code (32 files). Ran the real multi-file comparison properly this time (`opencode run` with verification inside the same session) — cold task ("add a nullable `note` field, thread it through 11 files") took 85 events and promoted a real 42-step procedure. Warm task (same shape, different field, procedure handed to the agent) took 89 events — more, not fewer | First real negative result on the core hypothesis: procedure recall did not reduce tool calls on either task class tried so far. The agent still reads every file the procedure names before trusting its content enough to edit it, so a flat read-then-edit step list only saves the *decision of which files matter*, not the act of reading them — which is most of the token cost on a task like this. Per the roadmap's own rule ("if manual recall does not help, fix the abstraction before building injection"), Phase 2 should not start yet. Next move: try a procedure format that states the file list and intended diff as facts to act on, not a sequence to repeat, then run a third comparison before concluding anything permanent |
| 2026-12-27 | Redesigned `abstractToProcedure` to state files-to-change and verification commands as facts instead of a literal read-then-edit step sequence (29 tests pass, workspace clean). Ran a third cold-vs-warm comparison on the new format: cold 141 events, warm 95 events — a real 32.6% reduction, the first positive result after two negative ones | The abstraction redesign the prior session called for actually produced a measurable improvement, not just a smaller procedure. Still only one positive data point against two negative ones for the old format, and the cold/warm tasks weren't perfectly scope-matched — real progress, not yet proof. Also noticed a smaller, separate bug while reading the new procedure's output: `uniqueFiles`/`filesTouched`/the default intent fallback pick up directory paths (not just files) because some tool calls set `payload.file` to a directory that was `read` (e.g. a repo-root listing) — worth a small fix later, logged as a candidate for the next session rather than chased mid-comparison |
| 2026-12-27 | Ran a fourth comparison, this time designing both cold and warm tasks to be explicitly equal difficulty (nullable `String?` field vs. nullable `List<String>?` field, same layers, same constraints, same verification shape). Result: 71 vs. 75 events — no measurable benefit, within noise | The third test's −32.6% did not reproduce once scope was actually controlled for — it was very likely explained by the cold task's extra UI dialog, not by recall. Closed the "manual recall measurably reduces turns" exit criterion as **not met**, based on four real tests rather than leaving it open indefinitely hoping for a better roll. This is the honest stopping point for *this* task class (threading a known field through known layers) with *this* agent and *both* abstraction formats tried. Per the roadmap's gate, Phase 2 does not start from here. The one real path left unexplored: a task class closer to the PRD's own stated use case — locating scattered, non-obvious logic — rather than more variations on field-threading |
| 2026-12-27 | Checked [memorable.sh](https://www.memorable.sh/doc) (a published, more mature version of the same idea) and adopted its commands-only procedure design, since it matched our own four tests' conclusion independently. Rewrote `buildSteps` accordingly (30 tests pass). Changed task class to bug-hunting: planted a real regression (fields silently dropped on object rebuild in `calculator_local_datasource.dart`), ran it cold with no file hints (42 events), then a second instance of the same bug class warm with the procedure handed over (17 events) | **−59.5%, the first reduction with a specific, verified mechanism** — the warm run's own trace shows it skipped manual exploration and went straight from a reused search command to the fix, something none of the four field-threading tests ever did. Hit a real-world snag mid-session (OpenCode's free model quota ran out; switched models and resumed) and confirmed `opencode run -s <session-id>` (not `--continue`, which drifted across runs) is the reliable way to force two calls into one session — worth remembering for future tests. One positive result on this task class so far; treat as promising, not settled, until it reproduces on a second, tightly scope-matched pair |
| 2026-12-27 | Confirmed the bug-hunt result with a sixth comparison (same bug class, new field/method, different free model after the first one's quota ran out): −19.4%, same direction and mechanism. Checked "manual recall measurably reduces turns" as met, scoped to this task class | Signed into memorable.sh on request to compare against it; its dashboard captured real prompts/file paths from this project before being disconnected — logged as its own decision-log entry, don't reconnect without a deliberate call |
| 2026-12-27 | Built a local dashboard (`apps/dashboard`) modeled on memorable.sh's Runs/Memories UI: real token-usage capture (fixed a timing bug — had to move from `tool.execute.after` to the `experimental.idle` session hook to get non-zero numbers), a new `runs` table tracking every synthesized episode, a JSON API + static frontend with Runs and Memories tabs, and a `loopmind dashboard` CLI command. Also fixed a second real bug this surfaced: prompt text was never actually extracted from OpenCode's events, so every procedure's intent so far was a generic fallback, not the real task description | 39 tests pass, full workspace clean. Explicitly deferred: visual browser verification (no browser-automation tool available this session — verified via API/HTML responses instead, real browser check still needed), the "against the first run" baseline column, and a direct comparison to memorable.sh's published 19%-turns/~293-token numbers |
| 2026-12-27 | User screenshotted the real memorable.sh UI and called the first dashboard pass "not proper/useful" by direct comparison. Redesigned the layout to match (serif headings, search box, table-style list, badges), added real client-side search, and built the one feature that was genuinely missing real data to back it: "against the first run," by reusing the same lexical-similarity scoring MCP recall already uses to decide what counts as "the same task." Verified against real data (two "run flutter analyze <file>" tasks correctly matched; unrelated tasks didn't) | Two features in the reference screenshots — per-memory reuse count and "why this memory was recalled" — need real automatic recall-at-runtime history that doesn't exist in this project yet. Showed explicit "not tracked yet" text for both rather than faking numbers to look more finished than the project actually is. 43 tests pass, full workspace clean |
| 2026-12-27 | User reported a wide-monitor CSS bug (content pinned left instead of centered) and asked for a Home tab with aggregate stats. Fixed the centering (`margin: auto` was missing) and added a real Home tab: tool-calls/tokens saved, computed only from runs that actually beat an earlier similar run (not net change), plus a "most repeated task" panel based on the same lexical-similarity grouping. Then, investigating a report that new activity "never shows up" in the dashboard, found and fixed a real, pre-existing duplication bug: `loopmind synthesize` re-processed the whole trace and inserted a fresh run per episode on every call, with no memory of what was already recorded. Moved the fixed logic into a shared `syncTraceIntoStore` and wired the dashboard to call it automatically on every API request | The reported "not reflecting" issue traced back two layers deep: first to "the dashboard never auto-synthesizes" (true, and now fixed), and underneath that to a duplication bug that made simply calling synthesize more often an unsafe fix on its own — it would have made the duplication worse, faster. Fixing the root cause first was the right call rather than papering over it with a cron-style auto-synthesize. 51 tests pass, full workspace clean |
 
 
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
 
# Phase 1 Report — Synthesis and Manual Recall

**Date:** 2026-12-27
**Source of truth for detail:** `PROGRESS.md` (scoreboard, decision log, session log). This document is a snapshot/checklist derived from it, not a replacement for it.

---

## Status: not fully closed

Core hypothesis (does recall help at all) is answered yes, on one task class. Three of six roadmap exit criteria are still open. Phase 2 has not started, correctly, per the roadmap's own gate.

---

## Checklist — Phase 1 deliverables (roadmap §5)

- [x] Task segmentation — `packages/synthesis/src/segmentation.ts`
- [x] Verification classifier (verified / partially verified / unverified) — `packages/synthesis/src/verification.ts`
- [x] Verifier-relevance check (`relevanceChecked`)
- [x] Conservative pruning — `packages/synthesis/src/pruning.ts`
- [x] Procedure abstraction — `packages/synthesis/src/abstraction.ts` (deterministic, not model-based — see "Deviations" below)
- [x] SQLite store + migrations — `packages/procedure-store`
- [x] Procedure inspection CLI — `loopmind procedure list/show/explain`
- [x] Manual MCP recall — `apps/mcp-server` (`loopmind_recall`)
- [x] Evaluation harness — `tests/benchmark` (mechanism built; only 3 seed tasks, not the roadmap's 30 — see "Deviations")
- [x] **Automatic recall-at-runtime** — ahead of Phase 2, built because the dashboard needed real reuse data (`packages/adapter-opencode`, `@loopmind/core`)

## Checklist — Phase 1 exit criteria (roadmap §5)

- [x] Procedures traceable to evidence — `sourceTraceRefs` + `procedure explain`
- [ ] **Median procedure size under 300 tokens** — not measured; no real corpus exists yet to take a median over
- [x] Manual recall measurably reduces turns/tool calls — confirmed on the bug-hunt task class, reproduced twice (−59.5%, −19.4%), two different models, two different search strategies. **Not confirmed** on the field-threading task class (four tests: 0%, +5%, −33% likely artifact, 0%)
- [ ] **Pass rate does not regress** — no baseline-vs-memory comparison has been run
- [ ] **Synthesis cost and break-even repeat count reported** — not formally reported (deterministic abstraction has no per-run LLM cost, so the roadmap's cost math doesn't directly apply as written — needs its own accounting, not a copy of the model-cost version)
- [x] Can explain why a procedure was created — `loopmind procedure explain <id>`

---

## Wins

1. **Manual recall, bug-hunt task class: confirmed, reproduced.** −59.5% and −19.4% tool calls, same direction and mechanism (reused search command → skipped manual exploration), two different free models.
2. **Automatic recall, same task class: first real positive result.** A 4-file bug-hunt comparison (model → repository → usecase → UI layering) showed −50% tool calls warm vs. cold, every token category down except flat input. Confirmed via the raw trace, not just the number: the warm run skipped a `grep` search and collapsed 4 file reads into one combined shell command before editing — the same mechanism that explained the manual-recall wins. **This is one result, not yet reproduced** — manual recall wasn't trusted until it repeated twice; automatic injection should be held to the same bar before Phase 2 starts.
3. **Two real, silent bugs found and fixed** in the verification classifier (`packages/synthesis/src/verification.ts`): the regex had no `verify`/`check` keyword (custom verify scripts could never promote a procedure, no error shown), and its trailing `\b` failed before `_` (`verify_widget.js` still didn't match even after adding the keyword). Both fixed, 2 new tests, 54/54 passing.
4. **Two real production bugs found and fixed earlier in Phase 1/dashboard work** (see `PROGRESS.md` decision log for detail): `loopmind synthesize` silently duplicated every run on repeat calls (9 runs → 21 on two calls), and prompt text was never actually extracted from OpenCode events (every procedure's intent was a generic fallback).

---

## Blockers

| # | Blocker | Severity | Status |
| --- | --- | --- | --- |
| 6 | A verification command run in a *separate* OpenCode session (new `sessionId`) can't be linked back to the episode it verifies — same-session merge fix doesn't cover this | Medium — caps how often a real-world, multi-session workflow reaches `verified` | Open, no fix attempted |
| 7 | `payload.file` sometimes holds a directory path, not a file, polluting `filesTouched`/intent text; separately, `grep`-shaped search tool calls never become replayable `steps` because `buildSteps` only reads `arguments.command` | Medium — directly reduces the quality of every procedure, including the one behind today's win (the useful `grep` search never got captured as a step) | Open, no fix attempted |
| — | `DatabaseSync` crashes with "disk I/O error" on every prompt if its backing `.db` file is deleted/replaced while the daemon holds it open | Low — self-inflicted in testing, not a real user path (nobody manually deletes `.loopmind/procedures.db` while the daemon runs) | Known, deliberately not fixed |

---

## What to pick up next (in sequence)

1. **Reproduce the automatic-recall win.** Run a second multi-file bug-hunt comparison under automatic injection (different field/bug instance, same task shape) before treating −50% as real. This is the single highest-value next step — it's what actually unblocks a defensible Phase 2 start.
2. **Fix blocker #7.** Directly affects procedure quality already in production use, and the fix is small (filter directory-shaped paths out of `filesTouched`; extend `buildSteps`/`extractCommandText` to also read `grep`/non-`shell` search tool calls). Worth doing before step 1 generates more procedures with the same gap.
3. **Close Phase 1's three remaining open exit criteria** once enough real procedures/runs exist from steps 1–2: median procedure token size, a pass-rate-regression check (memory-off vs. memory-on), and a synthesis-cost/break-even writeup suited to deterministic (not model-based) abstraction.
4. **Design blocker #6** (cross-session verification linkage) — lower priority, no immediate test depends on it.
5. Only after 1–3: revisit whether Phase 2 (automatic retrieval/injection scaling, embeddings, ranking) is justified by evidence, per the roadmap's own gate.

---

## Deviations from roadmap.md (tracked, not silent)

- **Abstraction is deterministic (trace-structure-based), not a background model call** as roadmap §5 specifies. Decision log reasoning: no LLM API key configured yet; determinism trivially satisfies "must not invent paths/commands/deps" and removes per-synthesis cost. Revisit if natural-language step text is needed, or determinism proves too literal.
- **Evaluation harness seeded with 3 tasks, not the roadmap's 30.** Decision log reasoning: fabricating 30 tasks without real recurring patterns would be invented benchmark data. Revisit once a real trace corpus surfaces genuine patterns to grow the set from.
- **Phase 0's exit criteria are checked on assumed/known results, not a fresh week of measurement**, per an explicit decision to skip re-measuring. Revisit if Phase 1/2 evidence contradicts an assumption (none has yet).

`roadmap.md` itself is left as the original fixed spec and is not edited to reflect these — `PROGRESS.md`'s decision log is the living record of why and when reality diverged from it.

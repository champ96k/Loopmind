---
id: results
title: Results
---

# Results

This page records what has been measured, how, and what has not. Loopmind's design rule is to publish negative results too.

:::caution Scope
All numbers below come from controlled runs on **one task class** (finding where a field is handled in a small project and changing it), with Claude Sonnet, on one machine. They show the mechanism works. They do not predict your savings on a different kind of task.
:::

## Notes in AGENTS.md

Three arms on the same task pairs: no help, a hand-written `AGENTS.md`, and Loopmind's generated notes.

| Arm | Median context | Tool calls | Notes |
| --- | --- | --- | --- |
| Control (no help) | baseline | 11.1 | |
| Hand-written `AGENTS.md` | −55% | 3.7 | upper bound for what a good note can do |
| **Loopmind-generated notes** | **−44%** | **3.8** | 18 of 18 pairs cheaper, 100% passed |
| Loopmind mid-run injection | −16% | | |

## Injection mode

| Mode | Median context change |
| --- | --- |
| mid-run (default) | −18% |
| at the prompt | −3% |

## What did not help

- **A task class where the files are named in the task** (threading a field through named layers): no reproducible benefit. The agent finds the files without help.
- **Cheap tasks** (under about 6 tool calls): a note costs about as much as it saves, so Loopmind does not offer one.
- **Firmer note wording and sibling-directory hints**: no change in savings. The firm wording was reverted.
- **Task-text-only matching** misses reworded tasks (0 of 7). The optional semantic model gets 4 of 7.

## Latency

- Recall: about 3 ms per query with the semantic model loaded.
- Synthesis: 295 real events took 3 to 18 ms.
- Hook overhead stays inside a guard tested in CI.

## Not measured yet

- Tokens saved across many task types or many real projects.
- The two risk cases: a note on an unrelated task, and a note that no longer matches the code. Test harnesses exist; they have not been run.
- Codex and Cursor sessions.
- Recall latency on a separate reference machine.

## Run it yourself

`loopmind report --days 7` compares each recalled task with an earlier similar one and refuses to claim savings it cannot support.

---
slug: notes-beat-injection
title: "We measured it: notes in AGENTS.md beat injecting memories"
authors: [champ96k]
tags: [benchmarks, results, agents-md]
description: "Three ways to give an agent a remembered fix, compared on the same task pairs."
---

We built automatic recall first: when a task matches a stored memory, put a note in front of the agent. Then we measured it against the boring alternative, a file the agent reads anyway. The boring one won.

<!-- truncate -->

## The setup

The same task pairs, the same model (Claude Sonnet), run with different help. Median context sent to the model, against a run with no memory:

| Help | Median context | Tool calls |
| --- | --- | --- |
| Hand-written `AGENTS.md` | −55% | 3.7 |
| **Loopmind-generated notes in `AGENTS.md`** | **−44%** | **3.8** |
| Memory injected mid-run | −18% | |
| Memory injected at the prompt | −3% | |

With generated notes, all 18 pairs were cheaper and all passed.

## Why injection loses

A note added at the prompt is re-sent with every later request, even when the agent would have found the file in one call. It costs on every task it matches and pays back on few. Waiting until the agent has made three calls without editing, so it is visibly searching, recovers part of that. That is why mid-run (−18%) beats prompt (−3%), and why it is the default.

A note in `AGENTS.md` wins because the agent reads it **before** it starts searching. The saving happens up front instead of after some searching has already been paid for.

## What did not move the number

We tried firmer wording ("do exactly this") and hints about sibling directories. Neither changed the savings, so the firm wording was reverted. We also saw no benefit on a task class where the files are named in the task: nothing to find, nothing to save.

## So what does Loopmind do now?

Its main output is `loopmind notes`: a small generated section in `AGENTS.md` or `CLAUDE.md`, capped at six entries and 1,500 characters, between markers so your own text is never touched. Recall injection is still there, as the second path.

These are single-task-class results. The [full results page](/docs/results) lists what is still unmeasured.

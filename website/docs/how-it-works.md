---
id: how-it-works
title: How it works
sidebar_position: 4
---

# How it works

Loopmind is a pipeline: **capture → segment → verify → abstract → store → recall**.

```text
agent hooks / plugin
        │  events (prompt, tool call, result, token usage)
        ▼
 .loopmind/traces/current.jsonl      ← append-only, redacted
        │  loopmind synthesize
        ▼
 segmentation → verification → pruning → abstraction
        ▼
 .loopmind/procedures.db             ← SQLite, local
        │
        ├── loopmind notes  → AGENTS.md / CLAUDE.md
        └── recall at run time → note handed to the agent
```

## Capture

Each connected agent reports events to Loopmind: the prompt, each tool call and its result, and token usage where the agent provides it. Every agent's events are converted to one common format, so the rest of the pipeline does not care which agent produced them.

Before anything is written, secrets are redacted (see [Privacy](/docs/privacy)) and files matching the policy's `exclude` list are skipped.

## Segmentation

The trace is split into **episodes**, one per task. A new episode starts at a session boundary or at a prompt that follows earlier work. Very short prompts such as "continue" are treated as follow-ups, not new tasks. When unsure, Loopmind splits rather than merges.

## When a task becomes a memory

An episode is classified as:

| Class | Meaning |
| --- | --- |
| **verified** | It edited files, and a test, build, lint or typecheck command then ran and exited 0, **and** that command is relevant to the files touched. |
| **partially verified** | A check passed but Loopmind cannot show it covered the changed files. |
| **unverified** | No passing check, or no edit. |

Only **verified** episodes are promoted to memories. Loopmind never invents a command or exit status that is not literally in the trace.

:::info Piped commands
A check such as `npm test | tail` hides the real exit status behind the pipe. The OpenCode plugin therefore runs piped shell commands with `set -o pipefail`, records that it did, and counts the check as verified only when the flag is present. Set `LOOPMIND_PIPEFAIL=0` to turn this off. The Claude Code integration does **not** do this, because it would bypass Claude's permission prompts; there, piped checks stay unverified.
:::

## Abstraction

A memory is built from trace facts only, with no model call. It holds:

- the **intent** (the task text),
- the **files touched** and the **change** that worked (the exact before and after text),
- the **verification command**,
- **preconditions** (see below), and trust data.

It does not contain a step-by-step replay of the session: the experiments showed that stating the facts works better than replaying actions.

## Preconditions and invalidation

When a memory is saved, Loopmind records what it depends on:

| Precondition | Meaning |
| --- | --- |
| `path_exists` | A file the change touched is still there. |
| `pattern_present` | The code the change replaced is still present. |
| `dependency_version` / `dependency_present` | A package the task relied on is unchanged. |
| `file_hash` | A file is byte-for-byte unchanged. |

Before a memory is used, these are checked against the current code. A relevant refactor suppresses the memory; an unrelated one does not. See [Memory lifecycle](/docs/reference/lifecycle).

## Recall

When a new task begins, Loopmind looks for a matching memory using three signals combined by reciprocal rank fusion:

1. an **exact** match on the task text,
2. a full-text (**FTS5**) search,
3. a **vector** match (optional semantic model, otherwise a lightweight hashing embedder).

Vector-only matches must clear a calibrated similarity threshold and a margin over the runner-up, so unrelated tasks stay silent. Ranking also uses trust and recency. A query takes about 3 ms.

A memory is only offered when it is worth the cost:

- The task that created it needed **at least 6 tool calls**. Cheaper tasks showed no saving in testing, only the cost of the added text.
- The task text shares at least two meaningful words with the memory.
- Its preconditions still hold.
- It was not already given in this conversation, and did not come from this same session.
- It has not been tried and found unhelpful: after three recalls, a memory stops being offered unless at least half of those runs were cheaper than the original.

## Two ways the agent receives a memory

1. **Notes in `AGENTS.md` / `CLAUDE.md`.** The agent reads them first, every session. This produced the largest measured saving. See [Notes](/docs/guides/notes).
2. **Mid-run injection.** If a matching memory exists and the agent has made **3 tool calls without editing anything**, it is still searching, so the note is added then. If it starts editing first, no note is given. See [Injection modes](/docs/guides/injection).

## Failure safety

Hooks and the plugin catch every error. If Loopmind cannot read its database, the agent keeps working without memory. A damaged database can be rebuilt from the trace with `loopmind recover`.

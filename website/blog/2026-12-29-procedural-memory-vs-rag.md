---
slug: procedural-memory-vs-rag
title: "Procedural memory vs RAG-style memory for coding agents"
authors: [champ96k]
tags: [memory, retrieval, design]
description: "Why we store how a task was finished instead of what was said."
---

Most "agent memory" stores what happened: conversations, facts, summaries, chunks of text found later by similarity. That is useful for recall of *information*. It is a poor fit for the thing that wastes a coding agent's time, which is *procedure*.

<!-- truncate -->

## Two different questions

A semantic memory answers "what do we know about the billing service?". A procedural memory answers "last time someone changed this field, where did the change go and what proved it worked?".

The second is narrower and more actionable. It has an expected shape: a place, a change, and a check with an exit code. That structure is what lets it be verified, and what lets it expire.

## What a Loopmind memory contains

- the **intent** (the task text),
- the **files** touched and the **exact change** that worked (the before and after text),
- the **verification command**,
- **preconditions**: the file still exists, the replaced code is still present, the dependency version has not moved.

There is no transcript, no summary, and no model call. It is built from facts in the trace, so it cannot contain a path or command that was never there.

## Why we dropped the step-by-step replay

Our first version stored the session as a sequence of steps: read this, grep that, edit here. In controlled runs it did not help where the files were already knowable, and it made agents re-execute old exploration. Stating the *facts* (the file, the change, the check) worked better, so that is what we keep.

## Retrieval is the easy part

Matching a new task to a memory is a small problem: exact match, SQLite FTS5 full-text search, and an optional vector match, merged by reciprocal rank fusion. It takes about 3 ms. The hard part is deciding when a memory is *safe to give*: whether the code it points to is still there, whether the source task was costly enough to be worth a note, and whether it has helped before.

That is why most of Loopmind's code is about verification and invalidation, not search.

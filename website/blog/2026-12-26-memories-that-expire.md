---
slug: memories-that-expire
title: "Memories that expire: invalidating agent memory when code changes"
authors: [champ96k]
tags: [invalidation, lifecycle, design]
description: "A remembered fix is a claim about your code. When the code changes, the claim has to be re-checked."
---

A stored fix says "in `model.js`, replace `FIELDS = ['title']` with `FIELDS = ['title', 'due']`". The day someone renames that file, the note is not just useless, it is misleading. A memory system without invalidation slowly poisons itself.

<!-- truncate -->

## Preconditions, recorded at save time

When a memory is created, Loopmind records what it depends on:

- `path_exists`: a file the change touched is still there.
- `pattern_present`: the code the change replaced is still present.
- `dependency_version` / `dependency_present`: a package the task relied on is unchanged.
- `file_hash`: a file is byte-for-byte unchanged.

Before a memory is given to an agent, these are checked against the current working tree. If one fails, the memory is suppressed. Cheap, deterministic, and no model involved.

## Relevant refactor versus unrelated refactor

We test both directions. A refactor that moves the file or changes the replaced code **suppresses** the memory. A refactor somewhere else in the repository **does not**. Over-invalidating throws away good memories; under-invalidating hands out bad ones.

## Lifecycle, with a paper trail

States are `verified`, `active`, `degraded`, `stale`, `rejected` and `pinned`, plus superseded versions. Each change is logged with its reason, and `loopmind procedure explain` prints the log.

- **Degraded:** reuse has failed more often than it succeeded.
- **Related-failure attribution:** a failed run only counts against a memory if it touched the same code. A failure in another part of the repo does not.
- **Auto-repair:** if a task finishes and verifies after a stale memory was recalled, the new run *supersedes* it with a new version. Old versions stay for audit (`procedure history`).
- **Pin and reject:** you can override. Pinned memories stay; rejected ones are never recalled or written into notes again.

## A guardrail, measured

`loopmind doctor` computes the **stale recall rate**: how often a memory that was handed out turned out to be stale. It should be zero, because stale memories are suppressed, so it is checked rather than assumed. Above 5% (over at least 5 recalls) it reports a problem.

## Honest caveat

These behaviors are covered by scenario tests on synthetic and fixture projects. They have not yet had a long soak on real, fast-changing repositories. That is the next thing to learn.

---
slug: what-counts-as-verified
title: "What counts as \"verified\"? How Loopmind decides a task is worth remembering"
authors: [champ96k]
tags: [verification, internals]
description: "The rules that keep failed and unchecked work out of memory, including the pipe that hides an exit code."
---

The most important line of code in a memory system is the one that decides what *not* to remember. Loopmind's rule is short: a task is remembered only if it changed files and a check then passed on those files.

<!-- truncate -->

## Three classes

| Class | Meaning |
| --- | --- |
| verified | Edited files, then a test, build, lint or typecheck ran and exited 0, and the command is relevant to what changed. |
| partially verified | A check passed, but nothing shows it covered the changed files. |
| unverified | No edit, or no passing check. |

Only **verified** tasks are promoted to memories. Loopmind never infers a command or an exit status that is not literally in the trace.

## "Relevant" is doing real work

Running `npm test` after editing `billing.ts` proves little if the tests never touch billing. The classifier requires the check command to reference something the task actually changed. If it cannot show that, the task stays at *partially verified* and is not remembered.

## The pipe that hides the exit code

On real project data, most unverified tasks were analysis with no edit. But a surprising number, 7 of 24 in one project, had a check that *did* pass and still could not be counted. The agent had run `npm test | tail -20`. The shell reports `tail`'s exit status, not the test's, so the trace shows success even if the tests failed.

We cannot trust that, and we cannot guess. On OpenCode the plugin runs piped checks under `set -o pipefail` and records that it did, and only then counts the check as verified. On Claude Code we deliberately do **not**, because rewriting a command requires approving it on the user's behalf, which would bypass permission prompts. So there, piped checks stay unverified, and the docs say so.

## Unknown stays unknown

Codex documents that its post-tool hook fires for shell commands even when they exit non-zero, but not the shape of the result. If an exit code is not in the response, Loopmind records the status as unknown. Unknown never counts as verified. We would rather remember less than remember something that failed.

## The tradeoff

This is conservative on purpose. You will see tasks marked unverified that a human would call fine. That is the right side to err on: a wrong memory costs a wrong note on every later task that matches it.

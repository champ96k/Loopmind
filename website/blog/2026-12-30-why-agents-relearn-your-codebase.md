---
slug: why-agents-relearn-your-codebase
title: "Why coding agents keep re-learning your codebase"
authors: [champ96k]
tags: [agents, memory, tokens]
description: "Every session starts with no memory of the last one. Here is what that costs, measured."
---

Open a coding agent on a project you have used it on for months and ask it to change a field. Watch what it does first. It lists a directory, greps for the field name, opens three files, and runs the tests to find out how this repo checks things. It did exactly this last week.

<!-- truncate -->

## The cost is not the answer, it is the search

In the task class we measured, the edit itself is tiny: one line in one file. What the agent spends is the path to that line. With no help, the median task took **11.1 tool calls**. With a short note that said where the change goes and which command checks it, the same tasks took **3.8**. The difference is almost entirely exploration.

Every one of those calls is re-sent as context on the next request, so the cost compounds. In our runs, median context sent to the model fell by **44%** when the note was present.

## Why this is not just "put it in the prompt"

You can fix this by hand. A good `AGENTS.md` is the best result we saw: 3.7 calls and −55% context. The trouble is that someone has to write and maintain it. Nobody updates it after every task, and a stale note is worse than none.

The information already exists. It is sitting in the trace of the last session that did a similar thing: the file that was read, the edit that landed, the command that proved it. Loopmind's job is to keep the part of that trace that was *verified*, and hand it back.

## What "verified" has to mean

Memory that records everything just records mistakes too. So Loopmind only keeps a task if it edited files and a test, build, lint or typecheck then passed, **and** that check actually covered the changed files. No passing check, no memory.

## What this does not claim

This is one task class (find a field, change it) on one model. Where the task already names the files, the agent finds them without help and there is nothing to save, so Loopmind stays silent there too. We publish those results as well, on the [results page](/docs/results).

If your agents re-search the same repository every day, that search is the part worth remembering.

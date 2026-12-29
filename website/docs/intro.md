---
id: intro
title: Introduction
slug: /intro
sidebar_position: 1
---

# Introduction

Loopmind is **procedural memory for coding agents**. It watches your agent work, keeps the tasks that ended with a passing check, and gives the next session the short note it needs: where the change goes and which command verifies it. The agent then skips most of the searching it would otherwise repeat.

:::note Status
Loopmind is an early release (`0.0.x`). The local features described here are built and tested. Where a result has been measured, this site gives the number and the conditions. Where it has not, it says so. See [Results](/docs/results).
:::

## The problem

Every new agent session starts without knowing your project. It searches for the same files, runs the same commands and makes the same discoveries it made last week. That costs tokens, time and money, and nothing carries over.

## What Loopmind does

1. **Records** each session through hooks or a plugin: prompts, tool calls, results and token counts. Secrets are redacted before anything is written.
2. **Verifies.** A task is only trusted if it edited files and a test, build, lint or typecheck then passed.
3. **Remembers.** A verified task becomes a short *procedure*: the file and change that worked, plus the check command.
4. **Hands it back** two ways: as notes written into `AGENTS.md` or `CLAUDE.md` (the larger saving), and as a note given to the agent mid-run when it is still searching.
5. **Keeps itself honest.** If the code a memory points to moves or changes, the memory is suppressed. Memories that stop helping are retired.

## Key features

- **Four agents, one memory.** Claude Code, OpenCode, Codex and Cursor all write the same trace format, so a fix learned in one is recalled in another.
- **Verified only.** Failed or unchecked work is never remembered.
- **Local and private.** No account, no server, no upload. See [Privacy](/docs/privacy).
- **Small notes.** A note is capped at 480 characters; the generated `AGENTS.md` section at 1,500.
- **Invalidation.** Memories carry preconditions (a file exists, a pattern is present, a dependency version) and are checked before use. See [Memory lifecycle](/docs/reference/lifecycle).
- **Measured.** `loopmind report` shows cost per task and whether a recalled memory helped.
- **Dashboard.** Run `loopmind dashboard --open` in a project to see runs, memories and savings in your browser. See the [dashboard guide](/docs/guides/dashboard).
- **Recoverable.** Backup, restore, and rebuild from the trace if the database is damaged.
- **Never blocks the agent.** Every hook and plugin call fails safe: if Loopmind errors, the agent carries on.

## Next steps

- [Install Loopmind](/docs/installation)
- [Quick start](/docs/quick-start)
- [How it works](/docs/how-it-works)
- [Connect your agent](/docs/agents/overview)

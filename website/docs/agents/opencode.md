---
id: opencode
title: OpenCode
---

# OpenCode

OpenCode connects through a real **plugin**. It needs **OpenCode 2.x**: the plugin uses OpenCode 2's plugin API. Check with `opencode --version`; if you are on 1.x, run `opencode upgrade --major`.

## Connect

```bash
cd your-project
loopmind install opencode
```

This adds the plugin's folder path to the `plugins` list in `opencode.jsonc` (or `opencode.json`, whichever the project has; `opencode.jsonc` is created if neither exists).

Your config file may contain comments and trailing commas; Loopmind reads that format. Before the first change it saves a copy as `opencode.jsonc.loopmind-backup`. If the file cannot be read at all, Loopmind leaves it untouched and tells you to add the path yourself.

## What the plugin does

- Records prompts, tool calls, results and **token usage** per request.
- Runs piped shell checks with `pipefail` so they can be verified (see below).
- Chooses a memory at the prompt and gives it to the agent mid-run, or at the prompt in `prompt` mode. See [Injection modes](/docs/guides/injection).
- Keeps working if the database is unreadable, using an in-memory store.

## Pipefail

A check such as `npm test | tail -20` reports `tail`'s exit status, not the test's. The plugin wraps piped commands so a failing test still fails the pipe, and records that it did so. Such a check then counts as verified. Disable with `LOOPMIND_PIPEFAIL=0`.

## Verify it works

```bash
loopmind doctor
opencode run "your task"
loopmind trace show
```

## Notes

`loopmind notes` writes to `AGENTS.md`, which OpenCode reads automatically.

---
id: files
title: Files and folders
---

# Files and folders

## In your project

```text
.loopmind/
  state.json            project state: initialized, paused, semantic
  traces/
    current.jsonl       the recorded events, one JSON object per line
  procedures.db         SQLite: runs, memories, versions, lifecycle log
  claude-session.json   per-session injection bookkeeping (also codex-/cursor-)
  backups/<timestamp>/  from `loopmind backup`
loopmind.policy.yaml    optional capture policy
AGENTS.md / CLAUDE.md   gets a marked Loopmind section from `loopmind notes`
```

Add `.loopmind/` to `.gitignore`. It can contain prompts and file paths from your sessions.

## Agent configuration Loopmind edits

| File | Agent |
| --- | --- |
| `.claude/settings.local.json` | Claude Code |
| `opencode.jsonc` or `opencode.json` (+ `.loopmind-backup`) | OpenCode |
| `.codex/hooks.json` | Codex |
| `.cursor/hooks.json` | Cursor |

Loopmind's entries are the ones containing `LOOPMIND_HOOK=1` (hooks) or the Loopmind plugin path (OpenCode). `loopmind uninstall` removes exactly those.

## The trace

`current.jsonl` is append-only and is the source of truth: the database can always be rebuilt from it. Each line is an event with a schema version, event type (`session_start`, `prompt`, `tool_call`, `tool_result`, `recall`, `session_checkpoint`, `session_end`), provider (`opencode`, `claude`, `codex`, `cursor`), session ID, timestamp, and, where captured, tool name, arguments, result status, exit code and token usage.

Inspect it with `loopmind trace show` or any JSON tool.

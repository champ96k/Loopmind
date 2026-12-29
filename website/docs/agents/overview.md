---
id: overview
title: Agents overview
sidebar_position: 1
---

# Agents overview

Loopmind connects to four agents. Each writes the same trace format, so memories are shared across them in a project.

| | Claude Code | OpenCode | Codex | Cursor |
| --- | --- | --- | --- | --- |
| Connects through | hooks | plugin | hooks | hooks |
| Config written | `.claude/settings.local.json` | `opencode.jsonc` | `.codex/hooks.json` | `.cursor/hooks.json` |
| Command | `loopmind install claude-code` | `loopmind install opencode` | `loopmind install codex` | `loopmind install cursor` |
| Prompts, tools, results | ✓ | ✓ | ✓ | ✓ |
| Token counts | ✓ from the session transcript | ✓ | ✓ per model request, if Codex reports them | ✗ not reported by Cursor |
| Mid-run memory | ✓ | ✓ (also at the prompt) | ✓ | ✓ after a tool result |
| Piped checks verified | ✗ | ✓ with `pipefail` | depends on Codex output | depends on Cursor output |
| Tested against a live session | ✓ | ✓ | ✗ sample payloads and docs | ✗ sample payloads and docs |

:::caution Codex and Cursor
The Codex and Cursor integrations were written from each tool's public hook documentation and tested with sample payloads. They have not yet been run against live sessions. Treat them as new, and run `loopmind report` after your first session to confirm tasks are being recorded as verified. If they are not, please report it.
:::

## One command for everything

```bash
loopmind setup          # init, then connect every agent found in the project
loopmind setup --all    # connect all four, even where no config exists yet
```

## What "connected" means

`loopmind doctor` and `loopmind status` show, per agent, whether Loopmind's hooks or plugin entry are present. Detection looks for a sign of the agent in the project:

| Agent | Detected when the project has |
| --- | --- |
| Claude Code | a `.claude/` folder or `CLAUDE.md` |
| OpenCode | `opencode.jsonc`, `opencode.json` or `.opencode/` |
| Codex | a `.codex/` folder |
| Cursor | a `.cursor/` folder |

If an agent is not detected, connect it by name: `loopmind install <agent>`.

## Several agents in one project

All connected agents write to the same `.loopmind/traces/current.jsonl` and `.loopmind/procedures.db`. A fix that Claude Code learned is recalled when Codex or Cursor starts a similar task. The provider of each event is recorded, so reports can tell them apart.

## MCP

Any agent that supports MCP can also call `loopmind_recall` for a manual lookup. See [MCP server](/docs/agents/mcp). It is optional; the hooks already hand memories over automatically.

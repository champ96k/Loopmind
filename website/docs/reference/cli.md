---
id: cli
title: Command reference
---

# Command reference

Run `loopmind --help` for the same list. Commands act on the project in the current directory.

## Setup

| Command | Description |
| --- | --- |
| `loopmind setup [--all]` | `init` then `install`. With `--all`, connects every supported agent even where none is detected. |
| `loopmind init` | Creates `.loopmind/` and marks the project as set up. Safe to repeat. |
| `loopmind install [agent\|--all]` | Connects detected agents. Name one (`claude-code`, `opencode`, `codex`, `cursor`) to connect it regardless of detection. |
| `loopmind uninstall` | Removes Loopmind's hooks and plugin entry from detected agents. Memories are kept. |
| `loopmind doctor` | Checks agent connections, database integrity, stale memories and the stale-recall guardrail. Exits non-zero if there are problems. |
| `loopmind backup` | Saves a copy of memories and trace. |
| `loopmind restore [folder]` | Restores the latest backup, or the named one. |
| `loopmind recover` | Checks the database; rebuilds it from the trace if damaged. |

## Capture

| Command | Description |
| --- | --- |
| `loopmind pause` | Stops recording and injection for this project. |
| `loopmind resume` | Starts again. |
| `loopmind trace show` | Lists recorded events with type, tool and failures. |

## Memory

| Command | Description |
| --- | --- |
| `loopmind synthesize [--rebuild]` | Turns the trace into runs and memories. `--rebuild` re-derives everything from the trace. |
| `loopmind semantic [on\|off]` | Shows or sets the local embedding model. |
| `loopmind recall [--explain] <task>` | Shows the memory the agent would get for a task, and with `--explain`, why. |
| `loopmind notes [--print] [--file F]` | Writes the generated section into `AGENTS.md`, or `F`. `--print` only shows it. |
| `loopmind procedure list` | Lists memories. |
| `loopmind procedure show <id>` | Shows steps and the recorded change. |
| `loopmind procedure explain <id>` | Shows evidence, state, validity and lifecycle log. |
| `loopmind procedure history <id>` | Shows every version. |
| `loopmind procedure pin <id>` | Keeps it in recall despite changes. |
| `loopmind procedure reject <id>` | Never recalls or writes it again. |
| `loopmind procedure restore <id>` | Undoes a rejection. |

## View

| Command | Description |
| --- | --- |
| `loopmind report [--days N]` | Tasks, cost and memory use over a period (default 7). |
| `loopmind status` | Project, capture and agent state, and number of events. |
| `loopmind dashboard [--port N] [--open]` | Local web view of runs and memories. |

## Global options

| Option | Description |
| --- | --- |
| `--help` | Show help. |
| `--version` | Show the version. |

## Other binaries

| Binary | Description |
| --- | --- |
| `loopmind-mcp` | MCP server with the `loopmind_recall` tool. See [MCP](/docs/agents/mcp). |

## Exit codes

`0` on success. Commands that fail, and `doctor` when it finds problems, set a non-zero exit code. Hooks always exit `0` so they can never block an agent.

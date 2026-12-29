---
id: claude-code
title: Claude Code
---

# Claude Code

Claude Code connects through **hooks**: shell commands Claude Code runs on events. Loopmind does not use an MCP server or a plugin for this.

## Connect

```bash
cd your-project
loopmind install claude-code
```

If the project has no `.claude/` folder or `CLAUDE.md` yet, naming the agent still works.

## What gets installed

Loopmind adds one hook per event to `.claude/settings.local.json`, which is Claude Code's personal, normally git-ignored settings file:

| Event | Used for |
| --- | --- |
| `SessionStart`, `SessionEnd` | Session boundaries. |
| `UserPromptSubmit` | Records the prompt and chooses a memory. |
| `PreToolUse` | Records the tool call (the Bash command, or the file and edit). |
| `PostToolUse`, `PostToolUseFailure` | Records the result and exit code; may add a memory to the context. |
| `Stop` | Reads the session transcript to record token usage. |

Each hook runs `node …/hook.js claude <Event>` and is marked `LOOPMIND_HOOK=1`. Your existing hooks and permissions in the same file are kept, and `loopmind uninstall` removes only Loopmind's own.

Claude Code's tool names are mapped to the common names: `Bash`→`shell`, `Edit`/`MultiEdit`→`edit`, `Write`→`write`, `Read`, `Grep`, `Glob`.

## How memory reaches Claude

1. **`CLAUDE.md` notes (recommended).** Run `loopmind notes --file CLAUDE.md`. Claude reads the file at the start of every session.
2. **Mid-run note.** When a matching memory exists and Claude has made 3 tool calls without editing, the hook returns the note as `additionalContext`, which Claude sees as extra context.

Loopmind does **not** change Claude's tool calls or approve anything on its behalf, so your permission prompts behave as usual.

## Token counts

On `Stop`, Loopmind reads the session transcript and sums token usage, counting each message once. This feeds `loopmind report` and the dashboard.

## Limits

- **Piped checks stay unverified.** `npm test | tail` hides the exit status. Rewriting the command to add `pipefail` would require Loopmind to approve it on your behalf, so it does not. Run checks without a pipe, or accept that those tasks are not remembered.
- Hooks start a Node process per event. Overhead is small, and a hook never blocks the agent.

## Verify it works

```bash
loopmind doctor
# work in Claude Code, then:
loopmind trace show
```

You should see `session_start`, `prompt`, `tool_call` and `tool_result` events, and a `session_checkpoint` with token usage when the session stops.

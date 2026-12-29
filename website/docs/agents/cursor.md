---
id: cursor
title: Cursor
---

# Cursor

Cursor connects through **hooks** in `.cursor/hooks.json`.

:::note Newer integration
This integration follows Cursor's public hook documentation and has had less real-world use than Claude Code and OpenCode. After your first session, run `loopmind report` to confirm tasks appear, and report anything unexpected.
:::

## Connect

```bash
cd your-project
loopmind install cursor
```

## What gets installed

Six observing hooks, each marked `LOOPMIND_HOOK=1`:

`sessionStart`, `beforeSubmitPrompt`, `postToolUse`, `postToolUseFailure`, `stop`, `sessionEnd`.

Loopmind deliberately does **not** register `preToolUse` or any `before*` execution hook except `beforeSubmitPrompt`, because those can block or change an action. Loopmind only observes. The prompt hook always replies `{"continue": true}`, so a Loopmind error can never block your prompt.

## Memory delivery

Cursor can accept extra context only after a tool result (`additional_context`), so memories are handed over there, after the agent has made 3 calls without editing.

## No token counts

Cursor does not report token usage to hooks, so cost and savings cannot be measured for Cursor sessions. Capture, verification, memories and notes still work.

## Notes

Cursor reads `AGENTS.md` in the project root. Run `loopmind notes` to write it.

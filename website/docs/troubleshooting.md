---
id: troubleshooting
title: Troubleshooting
---

# Troubleshooting

Start with:

```bash
loopmind doctor
loopmind status
```

## `loopmind: command not found`

The global npm bin folder is not on your `PATH`. Find it with `npm prefix -g` and add its `bin` subfolder to `PATH`.

## Node version errors

Loopmind needs Node 22.5 or newer for the built-in SQLite module. Check `node --version`.

## "Loopmind is not initialized"

Run `loopmind setup` (or `loopmind init`) in the project root.

## An agent shows "not detected"

Detection looks for that agent's folder or config in the project. Connect it by name:

```bash
loopmind install claude-code    # opencode | codex | cursor
```

## Nothing is recorded

1. `loopmind status` should show `Capture ● on`. If it says paused, run `loopmind resume`.
2. `loopmind doctor` should show each agent connected.
3. Restart the agent after installing; hooks and plugins load at start.
4. **Codex:** open `/hooks` and trust Loopmind's hooks.
5. **OpenCode:** run `opencode --version`; it must be 2.x.
6. Check whether `loopmind.policy.yaml` turns capture off.

Then do some work and run `loopmind trace show`.

## Tasks show as `unverified`

A task becomes a memory only if it edited files **and** a test, build, lint or typecheck then passed, and that command is relevant to the changed files. Common reasons for `unverified`:

- It was a question, with no edit.
- No check was run after the edit.
- The check was piped (`npm test | tail`). On OpenCode Loopmind handles this; on Claude Code it cannot. Run the check without a pipe.
- The check does not mention the files touched.
- The agent's response did not include an exit code (possible on Codex and Cursor).

`loopmind procedure explain` and the dashboard show why a given task was not saved.

## No memory is being handed to the agent

Memories are deliberately conservative. A memory is offered only when its source task needed at least 6 tool calls, the new task shares at least two meaningful words with it, its preconditions still hold, and it has not proven unhelpful. Use:

```bash
loopmind recall --explain "your task text"
```

to see the decision. The notes in `AGENTS.md` work independently of these rules.

## A note is wrong

```bash
loopmind procedure explain <id>
loopmind procedure reject <id>
loopmind notes
```

## The database is damaged

```bash
loopmind recover
```

rebuilds it from the trace. See [Backup and recovery](/docs/guides/backup).

## Existing `opencode.jsonc` not changed

If the file could not be parsed, Loopmind leaves it alone and prints the plugin path to add yourself.

## Dashboard will not start

If the port is in use, pick another: `loopmind dashboard --port 4100`. The dashboard must be started inside a project that has been set up.

## Stop everything

```bash
loopmind pause        # stop recording
loopmind uninstall    # remove hooks and plugin entries
```

## Still stuck

Collect `loopmind doctor` and `loopmind status` output, your OS, Node version and agent versions, and report the problem on the project's issue tracker.

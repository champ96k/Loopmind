---
id: memories
title: Managing memories
---

# Managing memories

```bash
loopmind procedure list
loopmind procedure show <id>
loopmind procedure explain <id>
loopmind procedure history <id>
loopmind procedure pin <id>
loopmind procedure reject <id>
loopmind procedure restore <id>
```

| Command | What it does |
| --- | --- |
| `list` | Every saved memory with its state and title. |
| `show` | The memory's steps and the change it records. |
| `explain` | Why it was saved: the evidence from the trace, its state, whether it is still valid, and its lifecycle log. |
| `history` | Every version, newest to oldest. A new successful run replaces a stale memory with a new version; old ones stay for audit. |
| `pin` | Keep it in recall even if its code changed or it failed once. |
| `reject` | Never recall it or write it into notes again. |
| `restore` | Undo a rejection. |

Use the full ID shown by `procedure list`.

## Fixing a wrong memory

If a note led the agent astray:

1. `loopmind procedure explain <id>` to see where it came from.
2. `loopmind procedure reject <id>`.
3. `loopmind notes` to regenerate the file without it.

## Recalling by hand

```bash
loopmind recall "add a due field to tasks"
loopmind recall --explain "add a due field to tasks"
```

shows the note the agent would be given for that task, using the same matching as automatic recall.

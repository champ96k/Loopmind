---
id: injection
title: Injection modes
---

# Injection modes

Besides notes, Loopmind can hand a memory to the agent while it works. Set the mode with the `LOOPMIND_INJECT` environment variable in the environment that starts your agent.

| Value | Behaviour |
| --- | --- |
| `midrun` (default) | The memory is chosen at the prompt but only given if the agent is still searching after **3 tool calls** with no edit. |
| `prompt` | The note is added to the prompt immediately. OpenCode only; other agents fall back to `midrun`. |
| `off` | Never inject. Notes in `AGENTS.md` still work. |

## Why `midrun` is the default

Measured on one task class with Sonnet, 20 pairs per mode:

| Mode | Median context change | Pairs cheaper |
| --- | --- | --- |
| `midrun` | −18% | most |
| `prompt` | −3% | few |

A note added at the prompt is re-sent with every later request, even when the agent would have found the file in one call. Waiting until the agent is visibly searching avoids that. If the agent starts editing first, it has found its place and gets no note.

## When a memory is not offered

See [How it works → Recall](/docs/how-it-works#recall). In short: the source task needed at least 6 tool calls, the words overlap enough, its preconditions still hold, and it has not proven unhelpful.

## Seeing why

```bash
loopmind recall --explain "add a due field to tasks"
```

prints the memory that would be chosen, or why none was.

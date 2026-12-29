---
id: lifecycle
title: Memory lifecycle
---

# Memory lifecycle

Every memory has a state. Loopmind recomputes it as evidence arrives, and logs each change with a reason (`procedure explain` shows the log).

| State | Meaning | Recalled? |
| --- | --- | --- |
| `verified` | Created from a verified task. | Yes |
| `active` | Has been reused successfully. | Yes |
| `degraded` | Reuse has failed more often than it succeeded. | No |
| `stale` | Its preconditions no longer hold (the code it points to changed). | No |
| `rejected` | You rejected it. | Never |
| `pinned` | You pinned it. | Yes, even if stale or degraded |
| superseded | A newer version replaced it. | No, kept for audit |

## Trust

Trust starts simple: counts of verified reuse successes and failures. There is no statistical model on top.

## Related-failure attribution

A failed run counts against a memory only if the run touched the **same code** the memory is about. A failure elsewhere does not degrade it.

## Auto-repair

When a task is done after a stale or degraded memory was recalled, and it passes verification, the new run **supersedes** the memory with a new version. The old version stays in `procedure history`.

## Guardrail

`loopmind doctor` reports the **stale recall rate**: how often a recalled memory later turned out to be stale. It reports a problem when more than **5%** of at least 5 recalls handed out a memory that is now stale. The check exists because this should stay at zero, and "should" is not evidence.

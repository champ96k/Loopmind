---
id: reports
title: Reports
---

# Reports

```bash
loopmind report --days 7
```

```text
Last 7 day(s): 12 task(s)
12-29 18:13  verified     5 calls   124k ctx           fresh   Fix model.js so update()…
12-29 18:15  verified     4 calls    77k ctx           fresh   Add the due field…

Passed a check: 12/12. Memories saved: 3.
Memory recall: 4 comparable task(s), 120k context saved in total (4 cheaper, 0 costlier). Confidence: low.
```

## Columns

- **Result:** `verified`, `partially verified` or `unverified` (see [How it works](/docs/how-it-works#when-a-task-becomes-a-memory)).
- **calls:** tool calls in the task.
- **ctx:** context sent to the model, in tokens, counting cached input. Shown only for agents that report tokens.
- **fresh / recalled:** whether a memory was handed to the agent.

## Reading the savings line

Loopmind only claims a saving when it can compare like with like: a task that used a memory against an earlier similar task that did not, in a **fresh session**. Tasks that continued an earlier session are marked "not comparable" and left out. The **confidence** label depends on how many comparisons there are. With few, it says `low`.

A note written into `AGENTS.md` is not counted as a recalled memory in this line. It simply makes the agent start closer to the answer; compare context per task before and after you add it.

## What to look for in a first week

1. Do tasks show as `verified`? If most show `unverified`, see [Troubleshooting](/docs/troubleshooting#tasks-show-as-unverified).
2. Are memories being saved?
3. After `loopmind notes`, do similar tasks use fewer calls and less context?
4. Did any note mislead the agent? Reject it.

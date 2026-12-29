---
id: dashboard
title: Dashboard
---

# Dashboard

The dashboard is a local web page that shows what Loopmind recorded and learned in a project: every task, every memory, and what they saved. It runs on your machine and needs no account.

## Open it

Run this **inside the project** you want to look at:

```bash
cd your-project
loopmind dashboard --open
```

```text
Loopmind dashboard running at http://127.0.0.1:52013
Press Ctrl+C to stop.
```

`--open` launches your default browser. Without it, copy the printed address into a browser yourself. The port is chosen automatically; use `--port 4000` to pick one. Press `Ctrl+C` in the terminal to stop it.

:::tip You need a project that has been set up
The dashboard reads the `.loopmind/` folder of the current directory. If you see "Loopmind is not set up", run `loopmind setup` first. If it opens but looks empty, do some work with your agent, then run `loopmind synthesize` (or just refresh: the dashboard syncs new events by itself).
:::

## What you will see

The top bar shows the project path and three tabs.

### Savings

![Savings tab](/img/dashboard/savings.png)

- **Context saved:** the headline number, measured against the run that created the memory. It shows a dash until a task has actually been handed a memory and can be compared fairly.
- **Tool calls saved**, **Memories that paid off**, **Cost of the note** (tokens a note adds per use) and **Tasks recorded**.
- **Context saved, run by run:** a chart that appears after the first comparable recalled task.
- **Where it saved** and **Recent runs.**

Loopmind only reports a saving when it can compare like with like (a fresh session against an earlier similar one). Until then it says so instead of guessing.

### Runs

![Runs tab](/img/dashboard/runs.png)

Every task your agent did, newest first, with:

- the task text and whether a check passed,
- the number of tool calls,
- **New tokens**, and the **Memory effect** (whether a memory was used),
- when it happened.

Search to filter. Click a run to open its steps on the right.

### Memories

![Memories tab](/img/dashboard/memories.png)

What Loopmind saved from tasks that passed a check. Open one to see exactly what the agent would be told: the file, the change that worked, and the check command. If a memory is wrong, delete it here: it is marked **rejected** (the same as `loopmind procedure reject <id>`) and is never recalled or written into notes again.

## Several projects

The dashboard shows one project at a time, the one you started it in. To look at another project, stop it and start it from that project's folder. You can run two at once on different ports:

```bash
cd project-a && loopmind dashboard --port 4001
cd project-b && loopmind dashboard --port 4002
```

## Using it from another machine

The dashboard only listens on `127.0.0.1` and rejects requests for any other host name, so it cannot be reached from your network. To use it on a remote machine, forward the port over SSH:

```bash
ssh -L 4000:127.0.0.1:4000 your-server
# on the server: loopmind dashboard --port 4000
# then open http://127.0.0.1:4000 on your own computer
```

## Prefer the terminal?

You can get the same information without a browser:

```bash
loopmind report --days 7     # tasks, cost and memory use
loopmind status              # capture and agent state
loopmind procedure list      # the saved memories
```

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Loopmind is not set up" | Run `loopmind setup` in the project, then start the dashboard again. |
| "Port … is already in use" | Pick another with `--port`, or leave it out for any free port. |
| The page is empty | No tasks recorded yet. Use your agent, then refresh. Check `loopmind status`. |
| Savings shows a dash | Normal until a recalled task can be compared with an earlier unaided one. |
| Browser did not open | Copy the printed address into your browser; `--open` needs a desktop environment. |

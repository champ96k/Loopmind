---
id: dashboard
title: Dashboard
---

# Dashboard

```bash
cd your-project
loopmind dashboard            # prints a URL
loopmind dashboard --open     # also opens your browser
loopmind dashboard --port 4000
```

The dashboard shows, for this project:

- **Home:** totals for tasks, verified rate, memories and measured savings.
- **Runs:** every task with its result, tool calls, context, and whether a memory was used.
- **Memories:** each saved procedure with its evidence, steps and how often it was used.

It refreshes itself and syncs new trace events on each request, so you do not need to run `synthesize` first.

## Security

- It listens on **127.0.0.1 only**, so other machines cannot reach it.
- It rejects requests addressed to any other host name, which blocks DNS-rebinding attacks from web pages.
- It only reads, with one exception: the delete button on a memory marks it rejected (the same as `procedure reject`).
- If the port is taken it says so; leave `--port` out to use any free port.

Stop it with `Ctrl+C`.

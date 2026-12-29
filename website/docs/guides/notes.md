---
id: notes
title: Notes in AGENTS.md
---

# Notes in AGENTS.md and CLAUDE.md

`loopmind notes` is the main way Loopmind saves tokens. It writes what it has learned into a file your agent already reads at the start of every session.

```bash
loopmind notes                      # AGENTS.md (OpenCode, Codex, Cursor)
loopmind notes --file CLAUDE.md     # Claude Code
loopmind notes --print              # show it without writing
```

## What it writes

A section like this, between two markers:

```markdown
<!-- loopmind:start -->
## Learned in this project (Loopmind)
Fixes that already passed a check here. Apply the same change to the place the task names.
- model.js: Add the due field to update(). Fix that worked: `FIELDS = ['title'];` -> `FIELDS = ['title', 'due'];`. Check: `node verify.js`.
<!-- loopmind:end -->
```

Rules:

- Anything you wrote outside the markers is never touched. Running `notes` again replaces only the marked section.
- It lists at most **6 entries** and about **1,500 characters**.
- Each entry names the file, the exact change that worked and the check command.
- It leaves out stale memories, junk titles, long literals and chained commands.
- Memories you rejected are never written; pinned ones are kept.

## Keeping it fresh

Run `loopmind synthesize && loopmind notes` now and then. The section is regenerated from the current memories, so stale ones drop out by themselves.

## Why notes beat injection

In a controlled test on one task class (18 task pairs), generated notes cut median context by **44%** and needed 3.8 tool calls instead of 11.1, with every pair cheaper and the same pass rate. Mid-run injection cut about 18%. The agent reads notes before it starts searching; an injected note arrives after some searching has already been paid for. Details and caveats are in [Results](/docs/results).

## Commit it or not?

The section describes your own codebase and contains no secrets, so committing it shares the benefit with your team. It does include file names and code fragments from your repo, so review it with `--print` first if the repository is public.

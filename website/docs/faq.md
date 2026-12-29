---
id: faq
title: FAQ
---

# FAQ

## Does it send my code anywhere?

No. Loopmind stores everything locally and makes no network calls. See [Privacy](/docs/privacy). The notes it writes become part of the prompt your agent sends to its own model provider, like any other context.

## Does it change how my agent behaves?

It adds short notes to context. It cannot block or approve actions, and every hook fails safe.

## Which agents work?

Claude Code, OpenCode 2.x, Codex and Cursor. Claude Code and OpenCode have had the most real-world use. Codex and Cursor are newer integrations built from their public hook documentation. See [Agents](/docs/agents/overview).

## Do I need a model or API key for Loopmind?

No. Synthesis is deterministic and uses no model. The optional semantic recall runs a small local model.

## How much will it save?

It depends on your tasks. On the one task class measured, notes cut median context by 44%. Tasks where the agent already knows where to look gain nothing. See [Results](/docs/results).

## Why does a task not become a memory?

It must edit files and then pass a relevant test, build, lint or typecheck. See [Troubleshooting](/docs/troubleshooting#tasks-show-as-unverified).

## Can several agents share memories?

Yes, within a project. All write to the same `.loopmind/` store.

## Can my team share memories?

Not yet. You can commit the generated section of `AGENTS.md`, which shares the notes (not the database).

## What if my code changes?

Memories carry preconditions and are checked before use. A relevant change makes a memory stale and it stops being recalled. See [Memory lifecycle](/docs/reference/lifecycle).

## How do I remove it?

`loopmind uninstall`, then `npm uninstall -g loopmind`, then optionally delete `.loopmind/`.

## Does it work on Windows?

It has not been tested.

## Is it free?

Yes. Loopmind is released under the MIT license.

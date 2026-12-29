---
id: quick-start
title: Quick start
sidebar_position: 3
---

# Quick start

This takes about five minutes of setup, then a few days of normal work before there is anything to see.

## 1. Set up the project

```bash
npm install -g loopmind
cd your-project
loopmind setup
loopmind doctor
```

## 2. Work as normal

Use your agent the way you always do. Loopmind records in the background. Nothing changes about how the agent behaves yet, because there is nothing to remember.

Check that it is recording:

```bash
loopmind status
```

```text
  Project   ✓ /path/to/your-project
  Capture   ● on
  Agent     ✓ claude-code connected
  Events    ● 42 recorded
```

## 3. Turn finished work into memories

```bash
loopmind synthesize
```

```text
2 episode(s) segmented: 2 verified, 0 partially verified, 0 unverified.
✓ 2 procedure(s) promoted to the store.
```

A task becomes a memory when it **edited files** and a **test, build, lint or typecheck then passed**. Read-only questions and unchecked edits are not remembered. See [How it works](/docs/how-it-works#when-a-task-becomes-a-memory).

List and inspect them:

```bash
loopmind procedure list
loopmind procedure show <id>
loopmind procedure explain <id>
```

## 4. Give the memories to your agent

```bash
loopmind notes                      # writes into AGENTS.md
loopmind notes --file CLAUDE.md     # for Claude Code
```

This adds a short generated section between `<!-- loopmind:start -->` and `<!-- loopmind:end -->` markers. Everything you wrote yourself in the file is left alone. Run it again any time: it replaces only its own section. Preview first with `loopmind notes --print`.

## 5. See what it did

```bash
loopmind report --days 7     # in the terminal
loopmind dashboard --open    # in your browser
```

The dashboard opens at a local address such as `http://127.0.0.1:52013` and shows your tasks, memories and savings. Run it inside the project; see the [dashboard guide](/docs/guides/dashboard) for what each tab shows.

## The daily loop

After the first setup you rarely need to do anything. A good rhythm:

1. Work normally.
2. Now and then run `loopmind synthesize && loopmind notes`.
3. Once a week, run `loopmind report --days 7`.

## Next steps

- [Agent guides](/docs/agents/overview), for agent-specific behaviour
- [Notes in AGENTS.md](/docs/guides/notes)
- [Command reference](/docs/reference/cli)

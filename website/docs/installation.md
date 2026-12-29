---
id: installation
title: Installation
sidebar_position: 2
---

# Installation

## Requirements

- **Node.js 22.5 or newer.** Loopmind uses the SQLite module built into Node. Check with `node --version`.
- At least one supported agent: Claude Code, OpenCode 2.x, Codex or Cursor.
- macOS or Linux. Windows has not been tested.

## Install from npm

```bash
npm install -g loopmind
loopmind --version
```

This installs two commands:

| Command | Purpose |
| --- | --- |
| `loopmind` | The command-line tool. |
| `loopmind-mcp` | An optional [MCP server](/docs/agents/mcp) for manual recall. |

## Connect a project

Inside the project you want Loopmind to learn from:

```bash
loopmind setup
```

`setup` initializes the project and connects every agent it finds there. If it finds none, or you want all four connected, use:

```bash
loopmind setup --all
```

To connect one agent by name:

```bash
loopmind install claude-code    # or: opencode | codex | cursor
```

Then check everything, and look at it in your browser:

```bash
loopmind doctor
loopmind dashboard --open
```

The [dashboard](/docs/guides/dashboard) shows each task, memory and saving for the project. Run it from the project folder.

`doctor` prints `✓ No problems found.` when the setup is healthy, or lists what to fix.

## What `setup` changes in your project

| Agent | File written | Notes |
| --- | --- | --- |
| Claude Code | `.claude/settings.local.json` | Adds hooks. Your own hooks and permissions are kept. |
| OpenCode | `opencode.jsonc` (or `opencode.json`) | Adds the plugin path. A copy of your original is saved as `opencode.jsonc.loopmind-backup`. |
| Codex | `.codex/hooks.json` | Codex asks you to review and trust the hooks before they run: open `/hooks` in Codex. |
| Cursor | `.cursor/hooks.json` | Observing hooks only; they never block an action. |

It also creates a `.loopmind/` folder (see [Files and folders](/docs/reference/files)). Add `.loopmind/` to your `.gitignore`: it holds your traces and memories.

## Update

```bash
npm install -g loopmind@latest
```

Run `loopmind install` again in each project afterwards so the hook paths point at the new version.

## Uninstall

To disconnect a project:

```bash
loopmind uninstall
```

This removes only Loopmind's own hooks and plugin entry. To remove the tool itself:

```bash
npm uninstall -g loopmind
```

Your `.loopmind/` folder is left in place so you do not lose memories. Delete it yourself if you want them gone.

## Install from source

```bash
git clone <repository-url> loopmind
cd loopmind
pnpm install
pnpm build
cd apps/cli && npm link
```

Rebuild with `pnpm build` after pulling changes; the link points at `dist/`.

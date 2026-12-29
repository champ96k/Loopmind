# Loopmind

Procedural memory for coding agents. Loopmind watches an agent session, synthesizes verified task procedures from the trace, and lets you (or the agent, via MCP) recall them on repeat tasks instead of re-exploring from scratch.

## What it does, in one paragraph

Loopmind watches your coding agent work, keeps the tasks that ended with a passing check, and gives the next session the short note it needs (where the code is, which command verified it) so it skips the search. The biggest measured saving comes from `loopmind notes`, which writes those notes into `AGENTS.md` / `CLAUDE.md` where the agent reads them first. In a controlled run on a real task class this cut median context by 44% with the pass rate unchanged (see `PROGRESS.md` for every number, including the runs that did not help). Everything stays on your machine.

## Install

```
npm install -g loopmind
```

Needs Node 22.5 or newer. Then, in each project you want Loopmind to learn from, run `loopmind init` and `loopmind install` (below). To see what it has learned, run `loopmind dashboard` in that project (`--open` opens your browser, `--port N` picks a port). The dashboard only listens on 127.0.0.1 and refuses requests addressed to any other host name.

Not on npm yet? Build from a checkout: see "Install the CLI globally" below.

## Agent notes and MCP

- **Claude Code:** `loopmind install` is enough. Memories also go into `CLAUDE.md` with `loopmind notes --file CLAUDE.md`.
- **OpenCode:** `loopmind install` adds the plugin to `opencode.jsonc` (a copy of your original is kept as `opencode.jsonc.loopmind-backup`). If your project has no OpenCode config yet, run `loopmind install opencode`.
- **Codex:** `loopmind install codex` writes `.codex/hooks.json`. Codex skips new hooks until you review them: open `/hooks` in Codex and trust Loopmind's.
- **Cursor:** `loopmind install cursor` writes `.cursor/hooks.json`.
- **Manual recall over MCP (any agent that supports it):** the package includes `loopmind-mcp`, a stdio server with one tool, `loopmind_recall`. It reads the project it is started in. Register it with, for example, `claude mcp add loopmind -- loopmind-mcp`, or in Cursor's `.cursor/mcp.json`: `{"mcpServers": {"loopmind": {"command": "loopmind-mcp"}}}`, or in Codex's `config.toml`: `[mcp_servers.loopmind]` with `command = "loopmind-mcp"`. This is optional: the hooks already hand memories to the agent automatically.

## Quick start

```
loopmind init              # once per project
loopmind install           # connects every agent it finds: OpenCode, Claude Code, Codex, Cursor
# ... work as normal for a few days ...
loopmind synthesize        # turn finished tasks into memories
loopmind notes             # write them into AGENTS.md (use --file CLAUDE.md for Claude Code)
loopmind report --days 7   # what it saved, and what it did not
loopmind doctor            # checks that everything is healthy
```

Useful extras: `loopmind recall "<task>"` shows what would be recalled and why; `loopmind procedure pin|reject|history <id>`; `loopmind semantic on` turns on rewording-tolerant matching (downloads a ~25 MB model once); `loopmind backup` / `restore` / `recover`; `loopmind pause` stops all capture.

## Supported agents

| Agent | Connects through | Captured | Memory delivered | Token counts |
| --- | --- | --- | --- | --- |
| OpenCode 2 | plugin | prompts, tools, results | prompt or mid-run | yes |
| Claude Code | hooks in `.claude/settings.local.json` | prompts, tools, results | mid-run context | yes (from transcript) |
| Codex | hooks in `.codex/hooks.json` (review them in `/hooks`) | prompts, tools, results | mid-run context | yes, if Codex reports them per request |
| Cursor | hooks in `.cursor/hooks.json` | prompts, tools, results | after a tool result | no |

All four write the same trace format, so a fix learned in one agent is recalled in another. The Codex and Cursor payload formats follow their public docs and are tested against sample payloads, not yet against live sessions: treat them as new.

## Prerequisites

- Node >= 22.5 (uses `node:sqlite`, which needs a recent Node)
- pnpm (`packageManager` pins `pnpm@12.31.0`)
- At least one supported agent (see the table above). For OpenCode it must be **2.x**: the plugin uses OpenCode 2's `@opencode/plugin` API. Run `opencode --version`; if you're on 1.x, run `opencode upgrade --major` first.

## Build

```
pnpm install
pnpm build
```

## Install the CLI globally

The CLI isn't published to npm yet, so install it from this checkout with `npm link`:

```
cd apps/cli
npm link
```

This puts `loopmind` on your PATH, resolving to `apps/cli/dist/index.js`. Confirm it works:

```
loopmind --version
loopmind --help
```

Rebuild (`pnpm build` from the repo root) after pulling changes; the link always points at `dist/`.

## Connect a project to OpenCode

Loopmind captures traces via a real OpenCode 2 plugin. Unlike earlier notes in this file's history, **no `npm link` is needed** for the plugin itself — `loopmind install` writes this package's own absolute build directory (`packages/adapter-opencode/dist`) straight into the target project's `opencode.jsonc`, since OpenCode 2's `plugins` config accepts a local directory path directly. (You do still need the `loopmind` CLI itself on PATH — see above.)

```
cd /path/to/your/project
loopmind init
loopmind install
```

`loopmind install` detects OpenCode (looks for `opencode.jsonc`, creating a minimal one if it doesn't exist) and adds the plugin entry. Verify with:

```
loopmind status
loopmind doctor
```

`opencode.jsonc` in the target project should now contain something like:

```jsonc
{
  "plugins": ["/path/to/Loopmind/packages/adapter-opencode/dist"]
}
```

**If you rebuild the adapter (`pnpm build`), restart OpenCode's background daemon** so it picks up the change — OpenCode 2 runs a persistent `opencode serve --service` process that caches plugin resolution:

```
pkill -f "opencode serve --service"
```

It restarts automatically on the next `opencode run`/session.

Now use `opencode` normally on that project. Every tool call, prompt, and session boundary is appended to `.loopmind/traces/current.jsonl`, with secrets redacted per `packages/policy`. Capture never calls a model or blocks the agent — see `loopmind pause` / `loopmind resume` if you need to stop it temporarily.

Confirm capture actually worked before trusting it — config looking right is not evidence:

```
loopmind status   # "Events  ● N recorded" with N > 0
loopmind trace show
```

## Turn a trace into procedures

After doing some real work (ideally something that ends in a passing test, build, lint, or typecheck command — that's what the verification classifier needs):

```
loopmind synthesize
loopmind procedure list
loopmind procedure show <id>
loopmind procedure explain <id>
```

Only episodes classified `verified` (a recognized verification command exited 0 after the last file edit, and no other check was left failing) get promoted into the procedure store at `.loopmind/procedures.db`.

## Manual recall via MCP

`apps/mcp-server` exposes a `loopmind_recall` tool over stdio MCP. Build it, then point your MCP client (Claude Code, OpenCode, etc.) at:

```
node /path/to/Loopmind/apps/mcp-server/dist/index.js
```

run with `cwd` set to the project whose `.loopmind/procedures.db` you want to query. It does an exact intent-hash match first, then a lexical fallback scoped to the same project — and returns nothing rather than a weak guess.

## What happens automatically

The OpenCode plugin does these without any command:

- Gives the agent a short note when a task resembles an earlier one that passed its check: the check command and the files changed.
- Saves the answer to an overview question such as "check progress", and reuses it while the code is unchanged (git projects only).
- Asks OpenCode to summarize a session once it sends over 50k tokens per request, when your next prompt arrives.

`loopmind pause` turns all three off, along with recording. Embeddings, a daemon and team sharing are not built.

## Phase 1 status

One exit criterion is open: the pass rate must not regress with memory. See "Current focus" in `PROGRESS.md`.

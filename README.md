# Loopmind

Procedural memory for coding agents. Loopmind watches an agent session, synthesizes verified task procedures from the trace, and lets you (or the agent, via MCP) recall them on repeat tasks instead of re-exploring from scratch.

This repo is a pnpm monorepo. Phase 0 (capture) and Phase 1 (synthesis + manual recall) are built; see `PROGRESS.md` for what is done, pending, and why. Capture against a live OpenCode session and the full synthesis pipeline are now proven working end-to-end on real data — **but whether recalling a procedure actually helps on a repeat task is still unproven and needs real daily usage to find out.**

## Prerequisites

- Node >= 22.5 (uses `node:sqlite`, which needs a recent Node)
- pnpm (`packageManager` pins `pnpm@12.31.0`)
- [OpenCode](https://opencode.ai) **2.x** installed — it's the only supported agent adapter right now, and the plugin is built against OpenCode 2's `@opencode/plugin` API, not OpenCode 1's `@opencode-ai/plugin`. Run `opencode --version`; if you're on 1.x, run `opencode upgrade --major` first.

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

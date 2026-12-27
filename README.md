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
loopmind
# Usage: loopmind <init|install|uninstall|status|pause|resume|doctor|trace show|synthesize|...>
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
loopmind status   # "Trace events recorded: N" with N > 0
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

Only episodes classified `verified` (a recognized verification command succeeded, and plausibly covers the files touched) get promoted into the procedure store at `.loopmind/procedures.db`.

## Manual recall via MCP

`apps/mcp-server` exposes a `loopmind_recall` tool over stdio MCP. Build it, then point your MCP client (Claude Code, OpenCode, etc.) at:

```
node /path/to/Loopmind/apps/mcp-server/dist/index.js
```

run with `cwd` set to the project whose `.loopmind/procedures.db` you want to query. It does an exact intent-hash match first, then a lexical fallback scoped to the same project — and returns nothing rather than a weak guess.

## Everything else (daemon, embeddings, retrieval, auto-injection)

Not built yet — those are Phase 2+. See `PROGRESS.md` for the full phase gate.

## How to complete Phase 1

Phase 1's code is done, tested, and green (`pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm benchmark`), **and capture against a live OpenCode 2 session is now proven working** — not just unit-tested. The first real, live-captured, `verified` procedure has been synthesized from a real project. What's still open is **evidence at scale, not code** — four exit criteria in `PROGRESS.md` need real numbers from sustained real usage before Phase 1 can be called done:

1. **Median procedure size** — one real procedure exists; no median yet.
2. **Manual recall measurably reduces turns or tool calls** — never been compared on a real repeat task.
3. **Pass rate does not regress** — no baseline-vs-with-procedures comparison has been run.
4. **Synthesis cost / break-even repeat count** — not yet reported (synthesis is deterministic right now, so marginal cost is ~0, but this still needs stating with real numbers).

To close these out:

1. Follow "Connect a project to OpenCode" above on a project you actually work in.
2. Do normal engineering tasks with OpenCode for a while — at least a few that end in a passing verification command (test, build, lint, typecheck, or — for Flutter/Dart — `flutter analyze`/`flutter test`/`dart analyze`/`dart test`).
3. Run `loopmind synthesize` and confirm real procedures get promoted (`loopmind procedure list`). Note: the verification classifier's relevance check needs the verification command to literally mention the file(s) touched (e.g. `flutter analyze lib/foo.dart`, not just `flutter analyze`) to reach `verified` rather than `partially_verified`.
4. When a similar task comes up again, manually pull the procedure (`loopmind procedure show <id>` or `loopmind_recall` over MCP) and feed it to the agent. Compare roughly how many turns/tool calls it took with vs. without.
5. Record what you observe — even rough numbers — in `PROGRESS.md`'s Scoreboard and Phase 1 exit criteria. Don't tick a box without a number behind it.
6. If manual recall doesn't noticeably help, fix the abstraction (`packages/synthesis`) before touching Phase 2's automatic retrieval/injection — that's an explicit rule in the roadmap, not a suggestion.

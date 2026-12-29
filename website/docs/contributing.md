---
id: contributing
title: Contributing
---

# Contributing

## Set up

```bash
git clone <repository-url> loopmind
cd loopmind
pnpm install
pnpm build
pnpm lint
pnpm test
```

Requirements: Node 22.5+ and pnpm.

## Layout

| Path | Contents |
| --- | --- |
| `apps/cli` | The `loopmind` command and the hook entry point. |
| `apps/dashboard` | The local dashboard server and its static pages. |
| `apps/mcp-server` | The `loopmind-mcp` server. |
| `packages/core` | Types, recall, notes rendering, preconditions. |
| `packages/event-protocol` | The common trace event format. |
| `packages/trace-store` | Append-only trace reading and writing. |
| `packages/procedure-store` | SQLite storage and migrations. |
| `packages/synthesis` | Segmentation, verification, pruning, abstraction, lifecycle. |
| `packages/retrieval` | Exact, full-text and vector retrieval, and the memory chooser. |
| `packages/capture` | Shared recording, pause and fail-safe helpers. |
| `packages/policy` | Capture policy and secret redaction. |
| `packages/adapter-*` | One package per agent. |
| `packages/agent-hooks` | The shared runner for hook-based agents. |
| `tests/` | Benchmarks, contract tests, retrieval accuracy and the A/B harness. |

## Adding an agent

An adapter implements `AgentAdapter` from `packages/adapter-sdk`: `detect`, `install`, `uninstall`, `getCapabilities`, `normalizeEvent` and `validateInstallation`. For an agent that runs a command per hook event, add a small *dialect* (event names, field names, how context is returned) and the shared runner in `packages/agent-hooks` does the rest. Add the adapter to the contract tests in `tests/adapter-contract`.

## Rules the project follows

- **Evidence over hope.** Do not tick a result without a number or a test. Record negative results.
- **Fail safe.** Nothing Loopmind does may stop an agent working.
- **Local by default.** No network calls without an explicit opt-in.
- **Facts only.** A memory never contains a path, command or exit status that is not in the trace.

## Building a release

```bash
pnpm bundle                 # builds release/ (bundled CLI, plugin, MCP server, dashboard)
sh scripts/smoke.sh         # installs the packed tarball in an empty folder and drives it
cd release && npm publish --access public
```

## Author

Loopmind is built by [Tushar Nikam](https://champ96k.com/) (aka champ96k): [GitHub](https://github.com/champ96k), [X](https://x.com/champ_96k), [LinkedIn](https://www.linkedin.com/in/tushar-nikam-dev/).

## Documentation

This site lives in `website/`:

```bash
cd website
npm install
npm start          # live preview
npm run build      # static site in website/build
```

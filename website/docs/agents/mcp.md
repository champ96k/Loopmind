---
id: mcp
title: MCP server
---

# MCP server

The package includes `loopmind-mcp`, a small [MCP](https://modelcontextprotocol.io) server over stdio with one tool:

| Tool | Input | Returns |
| --- | --- | --- |
| `loopmind_recall` | `query` (the task, as text) | The matching memory's note, or nothing if none is close enough. |

It reads the project it is started in, so register it per project. It is **optional**: hooks and the plugin already hand memories to the agent. MCP is useful as a manual lookup, or for an agent where hooks are not available.

## Register it

**Claude Code**

```bash
claude mcp add --scope project loopmind -- loopmind-mcp
```

Claude Code asks you to approve a project-scoped server the first time.

**Cursor**, in `.cursor/mcp.json`:

```json
{ "mcpServers": { "loopmind": { "command": "loopmind-mcp" } } }
```

**Codex**, in `config.toml`:

```toml
[mcp_servers.loopmind]
command = "loopmind-mcp"
```

**OpenCode**, in `opencode.jsonc`:

```json
{ "mcp": { "loopmind": { "type": "local", "command": ["loopmind-mcp"] } } }
```

:::note
The Claude Code command was tested. The Cursor, Codex and OpenCode snippets follow each tool's documented format but were not run.
:::

## Matching rules

The server uses the same retrieval as automatic recall, scoped to the project. It returns nothing rather than guessing when no memory is a close enough match.

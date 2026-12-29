/* global process */
// Builds the publishable package into release/: one bundled CLI, the hook runner, the OpenCode plugin and the MCP server.
// Run after `pnpm build`. Then `cd release && npm pack` (or `npm publish`).
import { build } from "esbuild";
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const out = "release";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/plugin`, { recursive: true });

const common = { bundle: true, platform: "node", target: "node22", format: "esm", logLevel: "warning", external: ["@huggingface/transformers"],
  // Bundled CommonJS dependencies still call require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } };

await build({ ...common, entryPoints: { index: "apps/cli/dist/index.js", hook: "apps/cli/dist/hook.js", "mcp-server": "apps/mcp-server/dist/index.js" }, outdir: `${out}/dist` });
await build({ ...common, entryPoints: { plugin: "packages/adapter-opencode/dist/plugin.js" }, outdir: `${out}/plugin` });
for (const f of ["index", "mcp-server"]) {
  const p = `${out}/dist/${f}.js`;
  const body = readFileSync(p, "utf8").replace(/^#!.*\n/, "");
  writeFileSync(p, `#!/usr/bin/env node\n${body}`);
  chmodSync(p, 0o755);
}
cpSync("apps/dashboard/public", `${out}/public`, { recursive: true });
cpSync("README.md", `${out}/README.md`);
cpSync("LICENSE", `${out}/LICENSE`);

writeFileSync(`${out}/plugin/package.json`, JSON.stringify({ name: "loopmind-opencode-plugin", private: true, type: "module", main: "./plugin.js", exports: { ".": "./plugin.js", "./server": "./plugin.js", "./plugin": "./plugin.js" } }, null, 2) + "\n");

const root = JSON.parse(readFileSync("package.json", "utf8"));
writeFileSync(`${out}/package.json`, JSON.stringify({
  name: "loopmind",
  version: root.version,
  license: "MIT",
  author: { name: "Tushar Nikam (champ96k)", url: "https://champ96k.com/" },
  description: "Procedural memory for coding agents. Remembers the fixes that passed a check and hands them to the next session. Works with Claude Code, OpenCode, Codex and Cursor.",
  type: "module",
  bin: { loopmind: "dist/index.js", "loopmind-mcp": "dist/mcp-server.js" },
  files: ["dist", "plugin", "public", "README.md", "LICENSE"],
  engines: { node: ">=22.5" },
  keywords: ["coding-agent", "ai-agent", "agent-memory", "claude-code", "opencode", "codex", "cursor", "mcp", "developer-tools", "token-savings", "context", "cli"],
  // Set these when publishing, once the docs site and repository have addresses.
  ...(process.env.LOOPMIND_HOMEPAGE ? { homepage: process.env.LOOPMIND_HOMEPAGE } : {}),
  ...(process.env.LOOPMIND_REPO ? { repository: { type: "git", url: process.env.LOOPMIND_REPO }, bugs: { url: `${process.env.LOOPMIND_REPO.replace(/\.git$/, "")}/issues` } } : {}),
  optionalDependencies: { "@huggingface/transformers": "^3.0.0" },
}, null, 2) + "\n");
process.stdout.write(`built ${out}\n`);

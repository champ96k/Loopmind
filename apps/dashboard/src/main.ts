#!/usr/bin/env node
// CLI entrypoint for the dashboard: starts the server against the current project and opens a browser.
import { exec } from "node:child_process";
import { join } from "node:path";
import { startDashboardServer } from "./server.js";

function openBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  exec(`${command} ${url}`);
}

async function main(): Promise<void> {
  const root = process.cwd();
  const { url } = await startDashboardServer({
    procedureDbPath: join(root, ".loopmind", "procedures.db"),
    tracePath: join(root, ".loopmind", "traces", "current.jsonl"),
    projectId: root,
    repoRoot: root,
  });
  console.log(`Loopmind dashboard running at ${url}`);
  openBrowser(url);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

#!/usr/bin/env node
// Runs the frozen benchmark tasks and reports pass/fail per untouchable verifier.
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { FROZEN_TASKS } from "./tasks.ts";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

interface TaskResult {
  id: string;
  passed: boolean;
  durationMs: number;
}

function runTask(task: (typeof FROZEN_TASKS)[number]): TaskResult {
  const start = Date.now();
  try {
    execSync(task.verifierCommand, { cwd: REPO_ROOT, stdio: "pipe" });
    return { id: task.id, passed: true, durationMs: Date.now() - start };
  } catch {
    return { id: task.id, passed: false, durationMs: Date.now() - start };
  }
}

function main(): void {
  const results = FROZEN_TASKS.map(runTask);
  for (const result of results) {
    console.log(`[${result.passed ? "PASS" : "FAIL"}] ${result.id} (${result.durationMs}ms)`);
  }
  const passCount = results.filter((r) => r.passed).length;
  console.log(`\n${passCount}/${results.length} passed.`);
  process.exitCode = passCount === results.length ? 0 : 1;
}

main();

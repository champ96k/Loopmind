#!/usr/bin/env node
// Loopmind command-line interface.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OpencodeAdapter } from "@loopmind/adapter-opencode";
import type { AgentAdapter } from "@loopmind/adapter-sdk";
import { readTrace } from "@loopmind/trace-store";

const LOOPMIND_DIR = ".loopmind";
const STATE_FILE = join(LOOPMIND_DIR, "state.json");
const TRACE_FILE = join(LOOPMIND_DIR, "traces", "current.jsonl");

interface State {
  initialized: boolean;
  paused: boolean;
}

function getAdapters(): AgentAdapter[] {
  return [new OpencodeAdapter()];
}

async function readState(root: string): Promise<State> {
  try {
    const raw = await readFile(join(root, STATE_FILE), "utf8");
    return JSON.parse(raw) as State;
  } catch {
    return { initialized: false, paused: false };
  }
}

async function writeState(root: string, state: State): Promise<void> {
  await mkdir(join(root, LOOPMIND_DIR), { recursive: true });
  await writeFile(join(root, STATE_FILE), JSON.stringify(state, null, 2));
}

async function cmdInit(root: string): Promise<void> {
  const state = await readState(root);
  if (state.initialized) {
    console.log("Loopmind is already initialized in this project.");
    return;
  }
  await writeState(root, { initialized: true, paused: false });
  console.log(`Initialized Loopmind in ${root}`);
  console.log("Run `loopmind install` to connect a supported coding agent.");
}

async function cmdInstall(root: string): Promise<void> {
  const state = await readState(root);
  if (!state.initialized) {
    console.error("Loopmind is not initialized. Run `loopmind init` first.");
    process.exitCode = 1;
    return;
  }

  let installedAny = false;
  for (const adapter of getAdapters()) {
    const detected = await adapter.detect();
    if (!detected) {
      console.log(`[${adapter.id}] not detected, skipping.`);
      continue;
    }
    await adapter.install();
    const health = await adapter.validateInstallation();
    console.log(`[${adapter.id}] installed. installed=${health.installed} compatible=${health.compatible}`);
    for (const warning of health.warnings) {
      console.log(`[${adapter.id}] warning: ${warning}`);
    }
    installedAny = true;
  }

  if (!installedAny) {
    console.log("No supported agents detected in this project.");
  }
}

async function cmdUninstall(_root: string): Promise<void> {
  for (const adapter of getAdapters()) {
    const detected = await adapter.detect();
    if (!detected) continue;
    await adapter.uninstall();
    console.log(`[${adapter.id}] uninstalled.`);
  }
}

async function cmdStatus(root: string): Promise<void> {
  const state = await readState(root);
  console.log(`Initialized: ${state.initialized}`);
  console.log(`Capture: ${state.paused ? "paused" : "active"}`);

  for (const adapter of getAdapters()) {
    const detected = await adapter.detect();
    if (!detected) {
      console.log(`[${adapter.id}] not detected`);
      continue;
    }
    const health = await adapter.validateInstallation();
    console.log(
      `[${adapter.id}] installed=${health.installed} compatible=${health.compatible}${
        health.warnings.length > 0 ? ` warnings=${health.warnings.join("; ")}` : ""
      }`,
    );
  }

  const { events, skippedLines } = await readTrace(join(root, TRACE_FILE));
  console.log(`Trace events recorded: ${events.length}${skippedLines > 0 ? ` (${skippedLines} skipped lines)` : ""}`);
}

async function cmdPause(root: string): Promise<void> {
  const state = await readState(root);
  state.paused = true;
  await writeState(root, state);
  console.log("Capture paused. Existing procedures are preserved.");
}

async function cmdResume(root: string): Promise<void> {
  const state = await readState(root);
  state.paused = false;
  await writeState(root, state);
  console.log("Capture resumed.");
}

async function cmdDoctor(root: string): Promise<void> {
  const state = await readState(root);
  const problems: string[] = [];
  if (!state.initialized) problems.push("Loopmind is not initialized (`loopmind init`).");

  const { skippedLines } = await readTrace(join(root, TRACE_FILE));
  if (skippedLines > 0) problems.push(`${skippedLines} malformed trace line(s) detected and skipped.`);

  for (const adapter of getAdapters()) {
    if (!(await adapter.detect())) continue;
    const health = await adapter.validateInstallation();
    if (!health.installed) problems.push(`[${adapter.id}] not installed.`);
    problems.push(...health.warnings.map((w) => `[${adapter.id}] ${w}`));
  }

  if (problems.length === 0) {
    console.log("No problems found.");
  } else {
    for (const problem of problems) console.log(`- ${problem}`);
  }
}

async function cmdTraceShow(root: string): Promise<void> {
  const { events, skippedLines } = await readTrace(join(root, TRACE_FILE));
  for (const event of events) {
    console.log(`${event.timestamp}  ${event.eventType.padEnd(14)} ${event.toolName ?? ""}`.trimEnd());
  }
  console.log(`\n${events.length} event(s)${skippedLines > 0 ? `, ${skippedLines} skipped line(s)` : ""}`);
}

const COMMANDS: Record<string, (root: string) => Promise<void>> = {
  init: cmdInit,
  install: cmdInstall,
  uninstall: cmdUninstall,
  status: cmdStatus,
  pause: cmdPause,
  resume: cmdResume,
  doctor: cmdDoctor,
  "trace show": cmdTraceShow,
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args.join(" ") in COMMANDS ? args.join(" ") : args[0];
  const handler = command ? COMMANDS[command] : undefined;

  if (!handler) {
    console.log("Usage: loopmind <init|install|uninstall|status|pause|resume|doctor|trace show>");
    process.exitCode = 1;
    return;
  }

  await handler(process.cwd());
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

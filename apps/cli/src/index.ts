#!/usr/bin/env node
// Loopmind command-line interface.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OpencodeAdapter } from "@loopmind/adapter-opencode";
import type { AgentAdapter } from "@loopmind/adapter-sdk";
import { readTrace } from "@loopmind/trace-store";
import { ProcedureStore } from "@loopmind/procedure-store";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { startDashboardServer } from "@loopmind/dashboard";

const LOOPMIND_DIR = ".loopmind";
const STATE_FILE = join(LOOPMIND_DIR, "state.json");
const TRACE_FILE = join(LOOPMIND_DIR, "traces", "current.jsonl");
const PROCEDURE_DB_FILE = join(LOOPMIND_DIR, "procedures.db");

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

async function cmdSynthesize(root: string): Promise<void> {
  const tracePath = join(root, TRACE_FILE);
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const result = await syncTraceIntoStore(store, tracePath, { projectId: root, repoRoot: root });
    if (result.episodeCount === 0) {
      console.log("No trace events to synthesize from.");
      return;
    }
    if (result.skippedCount > 0) console.log(`${result.skippedCount} episode(s) already recorded, skipped.`);
    console.log(
      `${result.episodeCount} episode(s) segmented: ` +
        `${result.verifiedCount} verified, ${result.partiallyVerifiedCount} partially verified, ${result.unverifiedCount} unverified.`,
    );
    console.log(`${result.promotedCount} procedure(s) promoted to the store.`);
  } finally {
    store.close();
  }
}

async function cmdProcedureList(root: string): Promise<void> {
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedures = store.list();
    if (procedures.length === 0) {
      console.log("No procedures stored yet. Run `loopmind synthesize` after recording a trace.");
      return;
    }
    for (const procedure of procedures) {
      console.log(`${procedure.id}  [${procedure.lifecycleState}]  ${procedure.intent}`);
    }
  } finally {
    store.close();
  }
}

async function cmdProcedureShow(root: string, id?: string): Promise<void> {
  if (!id) {
    console.error("Usage: loopmind procedure show <id>");
    process.exitCode = 1;
    return;
  }
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedure = store.getById(id);
    if (!procedure) {
      console.error(`No procedure found with id ${id}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Intent: ${procedure.intent}`);
    console.log(`State: ${procedure.lifecycleState} (version ${procedure.version})`);
    console.log("Steps:");
    procedure.steps.forEach((step, index) => console.log(`  ${index + 1}. ${step}`));
    console.log(`Verification: ${procedure.verification.command} (exit ${procedure.verification.exitCode})`);
    if (procedure.filesTouched.length > 0) console.log(`Files touched: ${procedure.filesTouched.join(", ")}`);
  } finally {
    store.close();
  }
}

async function cmdProcedureExplain(root: string, id?: string): Promise<void> {
  if (!id) {
    console.error("Usage: loopmind procedure explain <id>");
    process.exitCode = 1;
    return;
  }
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedure = store.getById(id);
    if (!procedure) {
      console.error(`No procedure found with id ${id}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Procedure ${procedure.id} was created ${procedure.createdAt}.`);
    console.log(
      `It was promoted because verification command \`${procedure.verification.command}\` succeeded ` +
        `(exit ${procedure.verification.exitCode})${
          procedure.verification.relevanceChecked ? ", and the command plausibly covered the changed files." : "."
        }`,
    );
    console.log(`Confidence: ${procedure.trust.confidence}.`);
    for (const ref of procedure.sourceTraceRefs) {
      console.log(`Source trace: ${ref.traceFilePath} (${ref.eventIds.length} event(s)).`);
    }
  } finally {
    store.close();
  }
}

async function cmdTraceShow(root: string): Promise<void> {
  const { events, skippedLines } = await readTrace(join(root, TRACE_FILE));
  for (const event of events) {
    console.log(`${event.timestamp}  ${event.eventType.padEnd(14)} ${event.toolName ?? ""}`.trimEnd());
  }
  console.log(`\n${events.length} event(s)${skippedLines > 0 ? `, ${skippedLines} skipped line(s)` : ""}`);
}

async function cmdDashboard(root: string): Promise<void> {
  const { url, close } = await startDashboardServer({
    procedureDbPath: join(root, PROCEDURE_DB_FILE),
    tracePath: join(root, TRACE_FILE),
    projectId: root,
    repoRoot: root,
  });
  console.log(`Loopmind dashboard running at ${url}`);
  console.log("Press Ctrl+C to stop.");

  const shutdown = () => {
    close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  await new Promise(() => {});
}

const COMMANDS: Record<string, (root: string, ...rest: string[]) => Promise<void>> = {
  init: cmdInit,
  install: cmdInstall,
  uninstall: cmdUninstall,
  status: cmdStatus,
  pause: cmdPause,
  resume: cmdResume,
  doctor: cmdDoctor,
  "trace show": cmdTraceShow,
  synthesize: cmdSynthesize,
  "procedure list": cmdProcedureList,
  "procedure show": cmdProcedureShow,
  "procedure explain": cmdProcedureExplain,
  dashboard: cmdDashboard,
};

const USAGE =
  "Usage: loopmind <init|install|uninstall|status|pause|resume|doctor|trace show|synthesize|" +
  "procedure list|procedure show <id>|procedure explain <id>|dashboard>";

function resolveCommand(args: string[]): { handler: (root: string, ...rest: string[]) => Promise<void>; rest: string[] } | undefined {
  for (let wordCount = Math.min(args.length, 2); wordCount >= 1; wordCount--) {
    const candidate = args.slice(0, wordCount).join(" ");
    const handler = COMMANDS[candidate];
    if (handler) return { handler, rest: args.slice(wordCount) };
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const resolved = resolveCommand(args);

  if (!resolved) {
    console.log(USAGE);
    process.exitCode = 1;
    return;
  }

  await resolved.handler(process.cwd(), ...resolved.rest);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

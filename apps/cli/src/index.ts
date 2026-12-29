#!/usr/bin/env node
// Loopmind command-line interface.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { OpencodeAdapter } from "@loopmind/adapter-opencode";
import type { AgentAdapter } from "@loopmind/adapter-sdk";
import { AGENTS_START, mergeAgentsFile, renderAgentsSection, type ProcedureLifecycleState } from "@loopmind/core";
import { readTrace } from "@loopmind/trace-store";
import { ProcedureStore } from "@loopmind/procedure-store";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { startDashboardServer } from "@loopmind/dashboard";
import { closestCommand, createTheme, renderHelp, renderLogo, renderRows, VERSION, type CommandHelp, type StatusRow } from "./ui.js";

const out = createTheme(process.stdout);
const err = createTheme(process.stderr);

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
    console.log(`${out.good("✓")} Loopmind is already initialized in this project.`);
    return;
  }
  await writeState(root, { initialized: true, paused: false });
  console.log(`${out.good("✓")} Initialized Loopmind in ${root}`);
  console.log(`${out.accent("→")} Run ${out.accent("loopmind install")} to connect a supported coding agent.`);
}

async function cmdInstall(root: string): Promise<void> {
  const state = await readState(root);
  if (!state.initialized) {
    console.error(`${err.bad("✗")} Loopmind is not initialized. Run ${err.accent("loopmind init")} first.`);
    process.exitCode = 1;
    return;
  }

  let installedAny = false;
  for (const adapter of getAdapters()) {
    const detected = await adapter.detect();
    if (!detected) {
      console.log(`${out.bad("✗")} ${adapter.id} ${out.dim("not detected, skipping")}`);
      continue;
    }
    await adapter.install();
    const health = await adapter.validateInstallation();
    const ok = health.installed && health.compatible;
    console.log(`${ok ? out.good("✓") : out.bad("✗")} ${adapter.id} ${ok ? out.good("connected") : out.bad("not connected")}`);
    for (const warning of health.warnings) {
      console.log(`  ${out.warn(warning)}`);
    }
    installedAny = true;
  }

  if (!installedAny) {
    console.log(out.dim("No supported agents detected in this project."));
  }
}

async function cmdUninstall(_root: string): Promise<void> {
  for (const adapter of getAdapters()) {
    const detected = await adapter.detect();
    if (!detected) continue;
    await adapter.uninstall();
    console.log(`${out.good("✓")} ${adapter.id} ${out.dim("disconnected")}`);
  }
}

async function cmdStatus(root: string): Promise<void> {
  const t = out;
  const state = await readState(root);
  const rows: StatusRow[] = [
    { label: "Project", symbol: state.initialized ? t.good("✓") : t.bad("✗"), value: state.initialized ? root : `${root} ${t.bad("(not initialized)")}` },
  ];
  if (!state.initialized) rows.push({ label: "Capture", symbol: t.dim("●"), value: t.dim("off") });
  else if (state.paused) rows.push({ label: "Capture", symbol: t.warn("●"), value: t.warn("paused") });
  else rows.push({ label: "Capture", symbol: t.good("●"), value: t.good("active") });

  let detectedAny = false;
  let installedAny = false;
  for (const adapter of getAdapters()) {
    if (!(await adapter.detect())) {
      rows.push({ label: "Agent", symbol: t.bad("✗"), value: `${adapter.id} ${t.bad("not detected")}` });
      continue;
    }
    detectedAny = true;
    const health = await adapter.validateInstallation();
    const ok = health.installed && health.compatible;
    installedAny ||= ok;
    const detail = ok ? "connected" : health.installed ? "incompatible version" : "not connected";
    rows.push({ label: "Agent", symbol: ok ? t.good("✓") : t.bad("✗"), value: `${adapter.id} ${ok ? t.good(detail) : t.bad(detail)}` });
  }

  const { events, skippedLines } = await readTrace(join(root, TRACE_FILE));
  rows.push({
    label: "Events",
    symbol: events.length > 0 ? t.good("●") : t.dim("●"),
    value: `${t.bold(String(events.length))} recorded${skippedLines > 0 ? t.warn(` (${skippedLines} skipped lines)`) : ""}`,
  });

  let next: [command: string, reason: string];
  if (!state.initialized) next = ["loopmind init", "set up this project"];
  else if (!detectedAny) next = ["loopmind install", "after adding a valid opencode.jsonc to this project"];
  else if (!installedAny) next = ["loopmind install", "connect your agent"];
  else if (state.paused) next = ["loopmind resume", "start recording again"];
  else if (events.length === 0) next = ["opencode", "do a task so there is something to record"];
  else next = ["loopmind dashboard", "see runs and memories"];

  rows.push({ label: "Next", symbol: t.accent("→"), value: `${t.accent(next[0])}  ${t.dim(next[1])}` });

  console.log(`\n${renderLogo(t)}\n\n${renderRows(t, rows)}\n`);
}

async function cmdPause(root: string): Promise<void> {
  const state = await readState(root);
  state.paused = true;
  await writeState(root, state);
  console.log(`${out.warn("●")} Capture ${out.warn("paused")}. ${out.dim("Existing procedures are preserved.")}`);
}

async function cmdResume(root: string): Promise<void> {
  const state = await readState(root);
  state.paused = false;
  await writeState(root, state);
  console.log(`${out.good("●")} Capture ${out.good("active")}.`);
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
    console.log(`${out.good("✓")} No problems found.`);
  } else {
    for (const problem of problems) console.log(`${out.bad("✗")} ${problem}`);
  }
}

const AGENTS_FILE = "AGENTS.md";

/** Rewrites the Loopmind section of AGENTS.md from the current memories. Returns how many rules it holds. */
async function refreshAgentsFile(root: string, store: ProcedureStore): Promise<number> {
  const section = renderAgentsSection(store.listByProject(root, root), root);
  const path = join(root, AGENTS_FILE);
  const existing = await readFile(path, "utf8").catch(() => "");
  const next = mergeAgentsFile(existing, section);
  if (next !== existing) await writeFile(path, next);
  return section === "" ? 0 : section.split("\n").filter((line) => line.startsWith("- ")).length;
}

async function cmdNotes(root: string, ...flags: string[]): Promise<void> {
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    if (flags.includes("--print")) {
      console.log(renderAgentsSection(store.listByProject(root, root), root) || out.dim("No verified memories to write yet."));
      return;
    }
    const rules = await refreshAgentsFile(root, store);
    console.log(rules === 0 ? out.dim("No verified memories to write yet, so AGENTS.md was not changed.") : `${out.good("✓")} ${rules} rule(s) written to ${AGENTS_FILE}. Your own text in that file is untouched.`);
  } finally {
    store.close();
  }
}

async function cmdSynthesize(root: string, ...flags: string[]): Promise<void> {
  const tracePath = join(root, TRACE_FILE);
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    if (flags.includes("--rebuild")) {
      // Runs are derived from the trace, so they can be rebuilt (for example after a segmentation fix).
      // Memories are kept: re-syncing finds the same content and keeps the existing procedure.
      const stale = store.listRuns(root, root);
      for (const run of stale) store.deleteRun(run.id);
      console.log(out.dim(`Rebuilding ${stale.length} run(s) from the trace; memories are kept.`));
    }
    const result = await syncTraceIntoStore(store, tracePath, { projectId: root, repoRoot: root });
    if (result.episodeCount === 0) {
      console.log(out.dim("No trace events to synthesize from."));
      return;
    }
    if (result.skippedCount > 0) console.log(out.dim(`${result.skippedCount} episode(s) already recorded, skipped.`));
    console.log(
      `${result.episodeCount} episode(s) segmented: ` +
        `${out.good(`${result.verifiedCount} verified`)}, ${out.warn(`${result.partiallyVerifiedCount} partially verified`)}, ${out.bad(`${result.unverifiedCount} unverified`)}.`,
    );
    console.log(`${result.promotedCount > 0 ? out.good("✓") : out.dim("●")} ${out.bold(String(result.promotedCount))} procedure(s) promoted to the store.`);
    if (result.verifiedCount === 0) {
      console.log(out.dim("A task becomes a memory when it edits files and a test, build, lint or typecheck then passes."));
    }
    // Keep the instruction file current, but only for projects that already opted in by running `loopmind notes`.
    const agents = await readFile(join(root, AGENTS_FILE), "utf8").catch(() => "");
    if (agents.includes(AGENTS_START)) await refreshAgentsFile(root, store);
    console.log(`${out.dim("See them with")} ${out.accent("loopmind procedure list")} ${out.dim("or")} ${out.accent("loopmind dashboard")}`);
  } finally {
    store.close();
  }
}

function lifecycle(state: ProcedureLifecycleState): string {
  if (state === "verified" || state === "active") return out.good(state);
  if (state === "rejected") return out.bad(state);
  return out.warn(state);
}

async function cmdProcedureList(root: string): Promise<void> {
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedures = store.list();
    if (procedures.length === 0) {
      console.log(`No procedures stored yet. Run ${out.accent("loopmind synthesize")} after recording a trace.`);
      return;
    }
    for (const procedure of procedures) {
      console.log(`${out.accent(procedure.id)}  ${lifecycle(procedure.lifecycleState)}  ${procedure.intent}`);
    }
  } finally {
    store.close();
  }
}

async function cmdProcedureShow(root: string, id?: string): Promise<void> {
  if (!id) {
    console.error(`${err.bold("Usage")}  ${err.accent("loopmind procedure show")} ${err.dim("<id>")}`);
    process.exitCode = 1;
    return;
  }
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedure = store.getById(id);
    if (!procedure) {
      console.error(`${err.bad("✗")} No procedure found with id ${id}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`${out.bold("Intent:")} ${procedure.intent}`);
    console.log(`${out.bold("State:")} ${lifecycle(procedure.lifecycleState)} ${out.dim(`(version ${procedure.version})`)}`);
    console.log(out.bold("Steps:"));
    procedure.steps.forEach((step, index) => console.log(`  ${out.accent(`${index + 1}.`)} ${step}`));
    console.log(`${out.bold("Verification:")} ${procedure.verification.command} ${out.dim(`(exit ${procedure.verification.exitCode})`)}`);
    if (procedure.filesTouched.length > 0) console.log(`${out.bold("Files touched:")} ${procedure.filesTouched.join(", ")}`);
  } finally {
    store.close();
  }
}

async function cmdProcedureExplain(root: string, id?: string): Promise<void> {
  if (!id) {
    console.error(`${err.bold("Usage")}  ${err.accent("loopmind procedure explain")} ${err.dim("<id>")}`);
    process.exitCode = 1;
    return;
  }
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedure = store.getById(id);
    if (!procedure) {
      console.error(`${err.bad("✗")} No procedure found with id ${id}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Procedure ${out.accent(procedure.id)} was created ${procedure.createdAt}.`);
    console.log(
      `It was promoted because verification command ${out.accent(procedure.verification.command)} succeeded ` +
        `(exit ${procedure.verification.exitCode})${
          procedure.verification.relevanceChecked ? ", and the command plausibly covered the changed files." : "."
        }`,
    );
    console.log(`${out.bold("Confidence:")} ${procedure.trust.confidence}`);
    for (const ref of procedure.sourceTraceRefs) {
      console.log(`${out.bold("Source trace:")} ${ref.traceFilePath} ${out.dim(`(${ref.eventIds.length} event(s))`)}`);
    }
  } finally {
    store.close();
  }
}

async function cmdTraceShow(root: string): Promise<void> {
  const { events, skippedLines } = await readTrace(join(root, TRACE_FILE));
  for (const event of events) {
    const failed = event.resultStatus === "error";
    const type = event.eventType.padEnd(18);
    const tool = event.toolName ? ` ${event.toolName}` : "";
    console.log(`${out.dim(event.timestamp)}  ${failed ? out.bad(type) : out.accent(type)}${tool}${failed ? out.bad(" ✗") : ""}`);
  }
  console.log(`\n${events.length} event(s)${skippedLines > 0 ? `, ${skippedLines} skipped line(s)` : ""}`);
}

async function cmdDashboard(root: string): Promise<void> {
  if (!(await readState(root)).initialized) {
    console.error(`${err.bad("✗")} Loopmind is not set up in ${root}, so there is nothing to show.`);
    console.error(`Run ${err.accent("loopmind dashboard")} inside the project you work on, or ${err.accent("loopmind init")} to set this one up.`);
    process.exitCode = 1;
    return;
  }

  const { url, close } = await startDashboardServer({
    procedureDbPath: join(root, PROCEDURE_DB_FILE),
    tracePath: join(root, TRACE_FILE),
    projectId: root,
    repoRoot: root,
  });
  console.log(`Loopmind dashboard running at ${out.accent(url)}`);
  console.log(out.dim("Press Ctrl+C to stop."));

  const shutdown = () => {
    close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  await new Promise(() => {});
}

interface Command extends CommandHelp {
  run: (root: string, ...rest: string[]) => Promise<void>;
}

const COMMANDS: Command[] = [
  { name: "init", group: "Setup", description: "Set up Loopmind in this project", run: cmdInit },
  { name: "install", group: "Setup", description: "Connect Loopmind to your coding agent", run: cmdInstall },
  { name: "uninstall", group: "Setup", description: "Disconnect Loopmind from your coding agent", run: cmdUninstall },
  { name: "doctor", group: "Setup", description: "Check for setup problems", run: cmdDoctor },
  { name: "pause", group: "Capture", description: "Stop recording agent activity", run: cmdPause },
  { name: "resume", group: "Capture", description: "Start recording again", run: cmdResume },
  { name: "trace show", group: "Capture", description: "List the recorded events", run: cmdTraceShow },
  { name: "synthesize", args: "[--rebuild]", group: "Memory", description: "Turn recorded work into procedures", run: cmdSynthesize },
  { name: "notes", args: "[--print]", group: "Memory", description: "Write what Loopmind learned into AGENTS.md", run: cmdNotes },
  { name: "procedure list", group: "Memory", description: "List saved procedures", run: cmdProcedureList },
  { name: "procedure show", args: "<id>", group: "Memory", description: "Show a procedure's steps", run: cmdProcedureShow },
  { name: "procedure explain", args: "<id>", group: "Memory", description: "Show why a procedure was saved", run: cmdProcedureExplain },
  { name: "status", group: "View", description: "Show project, capture and agent state", run: cmdStatus },
  { name: "dashboard", group: "View", description: "Start the local web dashboard", run: cmdDashboard },
];

function resolveCommand(args: string[]): { command: Command; rest: string[] } | undefined {
  for (let wordCount = Math.min(args.length, 2); wordCount >= 1; wordCount--) {
    const candidate = args.slice(0, wordCount).join(" ");
    const command = COMMANDS.find((c) => c.name === candidate);
    if (command) return { command, rest: args.slice(wordCount) };
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args[0] === "--version" || args[0] === "-v") {
    console.log(VERSION);
    return;
  }
  if (args.length === 0 || args[0] === "help" || args.includes("--help") || args.includes("-h")) {
    console.log(`\n${renderHelp(out, COMMANDS)}\n`);
    return;
  }

  const resolved = resolveCommand(args);
  if (!resolved) {
    const t = err;
    const suggestion = closestCommand(args, COMMANDS.map((c) => c.name));
    console.error(`${t.bad("✗")} Unknown command: ${args.join(" ")}`);
    if (suggestion) console.error(`  Did you mean ${t.accent(`loopmind ${suggestion}`)}?`);
    console.error(t.dim("  Run loopmind --help to see all commands."));
    process.exitCode = 1;
    return;
  }

  await resolved.command.run(process.cwd(), ...resolved.rest);
}

main().catch((error: unknown) => {
  console.error(`${err.bad("✗")} ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});

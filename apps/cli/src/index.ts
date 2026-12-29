#!/usr/bin/env node
// Loopmind command-line interface.
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeAdapter } from "@loopmind/adapter-claude-code";
import { CodexAdapter } from "@loopmind/adapter-codex";
import { CursorAdapter } from "@loopmind/adapter-cursor";
import { OpencodeAdapter } from "@loopmind/adapter-opencode";
import type { AgentAdapter } from "@loopmind/adapter-sdk";
import type { Procedure } from "@loopmind/core";
import { AGENTS_START, checkPreconditions, mergeAgentsFile, renderAgentsSection, renderProcedureNote, type ProcedureLifecycleState } from "@loopmind/core";
import { readTrace } from "@loopmind/trace-store";
import { ProcedureStore } from "@loopmind/procedure-store";
import { refreshLifecycle, staleRecallRate, syncTraceIntoStore } from "@loopmind/synthesis";
import { computeSavings, startDashboardServer } from "@loopmind/dashboard";
import { loadOnnxEmbedder, Retriever, HashingEmbedder } from "@loopmind/retrieval";
import { backupProject, listBackups, recoverProject, restoreProject } from "./maintenance.js";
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
  /** Match reworded tasks with a local embedding model. */
  semantic?: boolean;
}

function getAdapters(): AgentAdapter[] {
  const hookCommand = `node ${join(dirname(fileURLToPath(import.meta.url)), "hook.js")}`;
  return [new OpencodeAdapter(), new ClaudeCodeAdapter({ hookCommand }), new CodexAdapter({ hookCommand }), new CursorAdapter({ hookCommand })];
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

async function cmdInstall(root: string, ...rest: string[]): Promise<void> {
  const state = await readState(root);
  if (!state.initialized) {
    console.error(`${err.bad("✗")} Loopmind is not initialized. Run ${err.accent("loopmind init")} first.`);
    process.exitCode = 1;
    return;
  }

  // `loopmind install claude-code` connects that agent even where it has left no trace in the project yet.
  const all = rest.includes("--all") || rest[0] === "all";
  const wanted = rest.find((arg) => !arg.startsWith("--") && arg !== "all");
  const adapters = getAdapters();
  if (wanted && !adapters.some((a) => a.id === wanted)) {
    console.error(`${err.bad("✗")} Unknown agent "${wanted}". Choose one of: ${adapters.map((a) => a.id).join(", ")}.`);
    process.exitCode = 1;
    return;
  }
  let installedAny = false;
  for (const adapter of adapters) {
    if (wanted && adapter.id !== wanted) continue;
    const detected = wanted || all ? true : await adapter.detect();
    if (!detected) {
      console.log(`${out.bad("✗")} ${adapter.id} ${out.dim("not detected, skipping")}`);
      continue;
    }
    try {
      await adapter.install();
    } catch (error) {
      console.log(`${out.bad("✗")} ${adapter.id} ${out.bad("not connected")}`);
      console.log(`  ${out.warn((error as Error).message)}`);
      process.exitCode = 1;
      continue;
    }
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
    console.log(out.dim(`Connect one by name: loopmind install ${adapters.map((a) => a.id).join(" | ")}`));
  }
}

/** One step for a new project: set it up, then connect every agent found (or all four with --all). */
async function cmdSetup(root: string, ...rest: string[]): Promise<void> {
  await cmdInit(root);
  await cmdInstall(root, ...rest);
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

  if (await readFile(join(root, PROCEDURE_DB_FILE)).then(() => true, () => false)) {
    try {
      const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
      try {
        const verdict = store.integrityCheck();
        if (verdict !== "ok") problems.push(`The memory database is damaged (${verdict}). Run \`loopmind recover\`.`);
        const changes = refreshLifecycle(store, { projectId: root, repoRoot: root });
        if (changes.length > 0) console.log(out.dim(`Lifecycle: ${changes.length} memory state(s) updated.`));
        const all = store.listByProject(root, root);
        const stale = all.filter((p) => p.lifecycleState === "stale").length;
        if (stale > 0) problems.push(`${stale} memory(ies) are stale (their code changed) and will not be recalled until a new passing run repairs them.`);
        const rate = staleRecallRate(store.listRuns(root, root), all, root);
        if (rate.recalls >= 5 && rate.rate > 0.05) problems.push(`${Math.round(rate.rate * 100)}% of recalls handed out a memory that is now stale (guardrail: 5%).`);
      } finally {
        store.close();
      }
    } catch (error) {
      problems.push(`The memory database cannot be opened (${error instanceof Error ? error.message : String(error)}). Run \`loopmind recover\`.`);
    }
  }

  for (const adapter of getAdapters()) {
    if (!(await adapter.detect())) continue;
    const health = await adapter.validateInstallation();
    if (!health.installed) problems.push(`[${adapter.id}] not installed.`);
    problems.push(...health.warnings.filter((w) => !w.startsWith("Note:")).map((w) => `[${adapter.id}] ${w}`));
  }

  if (problems.length === 0) {
    console.log(`${out.good("✓")} No problems found.`);
  } else {
    for (const problem of problems) console.log(`${out.bad("✗")} ${problem}`);
    process.exitCode = 1;
  }
}

const AGENTS_FILE = "AGENTS.md";

/** Rewrites the Loopmind section of an instruction file from the current memories. Returns how many rules it holds. */
async function refreshAgentsFile(root: string, store: ProcedureStore, file = AGENTS_FILE): Promise<number> {
  const section = renderAgentsSection(store.listByProject(root, root), root);
  const path = join(root, file);
  const existing = await readFile(path, "utf8").catch(() => "");
  const next = mergeAgentsFile(existing, section);
  if (next !== existing) await writeFile(path, next);
  return section === "" ? 0 : section.split("\n").filter((line) => line.startsWith("- ")).length;
}

async function cmdNotes(root: string, ...flags: string[]): Promise<void> {
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    refreshLifecycle(store, { projectId: root, repoRoot: root });
    if (flags.includes("--print")) {
      console.log(renderAgentsSection(store.listByProject(root, root), root) || out.dim("No verified memories to write yet."));
      return;
    }
    // Claude Code reads CLAUDE.md, most other agents read AGENTS.md.
    const at = flags.indexOf("--file");
    const file = at !== -1 && flags[at + 1] ? flags[at + 1]! : AGENTS_FILE;
    const rules = await refreshAgentsFile(root, store, file);
    console.log(rules === 0 ? out.dim(`No verified memories to write yet, so ${file} was not changed.`) : `${out.good("✓")} ${rules} rule(s) written to ${file}. Your own text in that file is untouched.`);
  } finally {
    store.close();
  }
}

async function cmdReport(root: string, ...flags: string[]): Promise<void> {
  const at = flags.indexOf("--days");
  const days = at !== -1 ? Number(flags[at + 1]) || 7 : 7;
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const all = store.listRuns(root, root).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const firstOfSession = new Set<string>();
    const seen = new Set<string>();
    for (const run of all) {
      if (!seen.has(run.sessionId)) firstOfSession.add(run.id);
      seen.add(run.sessionId);
    }
    const runs = all.filter((run) => run.createdAt >= since);
    if (runs.length === 0) {
      console.log(out.dim(`No tasks recorded in the last ${days} day(s).`));
      return;
    }
    const ctx = (run: (typeof runs)[number]) => (run.tokenUsage ? run.tokenUsage.input + run.tokenUsage.cacheRead + run.tokenUsage.cacheWrite : undefined);
    console.log(out.bold(`Last ${days} day(s): ${runs.length} task(s)`));
    for (const run of runs) {
      const c = ctx(run);
      console.log(
        [
          run.createdAt.slice(5, 16).replace("T", " "),
          run.verificationStatus === "verified" ? out.good("verified ") : out.dim(run.verificationStatus.slice(0, 9).padEnd(9)),
          String(run.toolCallCount).padStart(3) + " calls",
          (c === undefined ? "    -" : `${Math.round(c / 1000)}k`.padStart(5)) + " ctx",
          run.recalledProcedureId ? out.accent("memory ") : "       ",
          firstOfSession.has(run.id) ? "fresh " : out.dim("later "),
          run.intent.replace(/\s+/g, " ").slice(0, 60),
        ].join("  "),
      );
    }
    // Each memory-assisted task is compared with the unaided runs of the same task, and only if it opened its own session.
    const savings = computeSavings(all, store.listByProject(root, root));
    console.log("");
    console.log(`Passed a check: ${runs.filter((r) => r.verificationStatus === "verified").length}/${runs.length}. Memories saved: ${store.listByProject(root, root).filter((p) => p.lifecycleState === "verified").length}.`);
    if (savings.measuredWithTokens > 0) {
      const kind = savings.contextSaved >= 0 ? "saved" : "cost extra";
      console.log(`Memory recall: ${savings.measuredWithTokens} comparable task(s), ${Math.abs(Math.round(savings.contextSaved / 1000))}k context ${kind} in total (${savings.cheaper} cheaper, ${savings.costlier} costlier). Confidence: ${savings.confidence}.`);
    } else if (savings.recalledRuns > 0) {
      console.log(out.dim(`${savings.recalledRuns} task(s) used a memory but none can be compared yet: each needs its own fresh session and an earlier unaided run of the same task.`));
    } else {
      console.log(out.dim("No task has used a memory yet."));
    }
    console.log(out.dim("A rule you wrote into AGENTS.md with `loopmind notes` is not counted as a memory here; it just makes the agent start closer to the answer."));
  } finally {
    store.close();
  }
}

async function cmdRecall(root: string, ...words: string[]): Promise<void> {
  const explain = words.includes("--explain");
  const query = words.filter((w) => w !== "--explain").join(" ").trim();
  if (query === "") {
    console.log(out.dim("Usage: loopmind recall [--explain] <what you are about to do>"));
    return;
  }
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  const semantic = (await readState(root)).semantic === true;
  const embedder = (semantic ? await loadOnnxEmbedder() : undefined) ?? new HashingEmbedder();
  const retriever = new Retriever(embedder);
  try {
    const ranked = await retriever.search(store.listByProject(root, root), query);
    const best = ranked[0];
    console.log(best ? `${renderProcedureNote(best.procedure)}\n\n${out.dim(`See why: loopmind procedure explain ${best.procedure.id}`)}` : out.dim("No saved memory matches that task."));
    if (explain) {
      console.log(`\n${out.bold("Retrieval")} ${out.dim(`(${embedder.id})`)}`);
      for (const r of ranked.slice(0, 5)) {
        const sig = r.signals;
        const parts = [sig.exact ? "exact" : "", sig.lexical ? `keywords #${sig.lexical}` : "", sig.keyword ? `FTS5 #${sig.keyword}` : "", sig.vector ? `vector #${sig.vector} (cos ${sig.cosine})` : "", `trust ${sig.trust.toFixed(2)}`, `recency ${sig.recency.toFixed(2)}`].filter(Boolean);
        console.log(`  ${r.score.toFixed(4)}  ${out.accent(r.procedure.id.slice(0, 8))}  ${r.procedure.intent.slice(0, 50)}  ${out.dim(parts.join(", "))}`);
      }
      if (ranked.length === 0) console.log(out.dim("  nothing passed the keyword or vector gates"));
    }
  } finally {
    retriever.close();
    store.close();
  }
}

async function cmdSemantic(root: string, mode?: string): Promise<void> {
  const state = await readState(root);
  if (mode !== "on" && mode !== "off") {
    console.log(`Semantic recall is ${state.semantic ? out.good("on") : out.dim("off")}. Turn it on or off with \`loopmind semantic on|off\`.`);
    return;
  }
  if (mode === "on") {
    console.log(out.dim("Loading the embedding model (a one-time download of about 25 MB)..."));
    const embedder = await loadOnnxEmbedder();
    if (!embedder) {
      console.error(`${err.bad("✗")} The model could not be loaded. Is @huggingface/transformers installed and the network reachable? Recall keeps using keywords.`);
      process.exitCode = 1;
      return;
    }
    console.log(`${out.good("✓")} ${embedder.id} loaded.`);
  }
  await writeState(root, { ...state, semantic: mode === "on" });
  console.log(`${out.good("✓")} Semantic recall ${mode}. A running agent session picks it up on its next start.`);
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
    console.log(`${out.bold("State:")} ${lifecycle(procedure.lifecycleState)}  ${out.bold("Version:")} ${procedure.version}  ${out.bold("Confidence:")} ${procedure.trust.confidence}  ${out.dim(`(${procedure.trust.verifiedReuseSuccesses} good reuse, ${procedure.trust.verifiedReuseFailures} failed)`)}`);
    const check = checkPreconditions(procedure, root);
    console.log(`${out.bold("Still valid:")} ${check.ok ? out.good("yes") : out.bad("no")}${check.ok ? "" : ` ${out.dim(check.failed.map((f) => `${f.kind} ${f.value.slice(0, 60)}`).join("; "))}`}`);
    for (const entry of store.lifecycleLog(procedure.id)) {
      console.log(`  ${out.dim(entry.at.slice(0, 16).replace("T", " "))}  ${entry.from} -> ${entry.to}  ${out.dim(entry.reason)}`);
    }
    for (const ref of procedure.sourceTraceRefs) {
      console.log(`${out.bold("Source trace:")} ${ref.traceFilePath} ${out.dim(`(${ref.eventIds.length} event(s))`)}`);
    }
  } finally {
    store.close();
  }
}

async function cmdProcedureHistory(root: string, id?: string): Promise<void> {
  if (!id) {
    console.error(`${err.bold("Usage")}  ${err.accent("loopmind procedure history")} ${err.dim("<id>")}`);
    process.exitCode = 1;
    return;
  }
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const versions = store.history(id);
    if (versions.length === 0) {
      console.error(`${err.bad("✗")} No procedure found with id ${id}.`);
      process.exitCode = 1;
      return;
    }
    for (const p of versions) {
      console.log(`v${p.version}  ${out.accent(p.id)}  ${lifecycle(p.lifecycleState)}  ${out.dim(p.createdAt.slice(0, 16).replace("T", " "))}  ${p.filesTouched.join(", ")}`);
    }
  } finally {
    store.close();
  }
}

/** Pins, unpins, rejects or restores a memory. Returns without changing anything when the id is unknown. */
async function setUserVerdict(root: string, id: string | undefined, change: Partial<Pick<Procedure["trust"], "manualPin" | "manualRejection">>, done: string): Promise<void> {
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));
  try {
    const procedure = id ? store.getById(id) : undefined;
    if (!procedure) {
      console.error(`${err.bad("✗")} No procedure found with id ${id ?? "(none given)"}.`);
      process.exitCode = 1;
      return;
    }
    store.setTrust(procedure.id, { ...procedure.trust, ...change });
    if (change.manualRejection === false && procedure.lifecycleState === "rejected") store.setLifecycleState(procedure.id, "verified", "restored by the user");
    refreshLifecycle(store, { projectId: root, repoRoot: root });
    console.log(`${out.good("✓")} ${done}`);
  } finally {
    store.close();
  }
}

const cmdProcedurePin = (root: string, id?: string) => setUserVerdict(root, id, { manualPin: true }, "Pinned: it stays in recall even if its code changes.");
const cmdProcedureReject = (root: string, id?: string) => setUserVerdict(root, id, { manualRejection: true, manualPin: false }, "Rejected: it will not be recalled or written to AGENTS.md.");
const cmdProcedureRestore = (root: string, id?: string) => setUserVerdict(root, id, { manualRejection: false }, "Restored.");

async function cmdBackup(root: string): Promise<void> {
  const target = await backupProject(root);
  console.log(`${out.good("✓")} Backed up to ${target}`);
}

async function cmdRestore(root: string, from?: string): Promise<void> {
  const target = from ?? (await listBackups(root)).at(-1);
  if (!target) {
    console.error(`${err.bad("✗")} No backup to restore. Pass a backup folder, or make one with \`loopmind backup\`.`);
    process.exitCode = 1;
    return;
  }
  try {
    await restoreProject(root, target);
    console.log(`${out.good("✓")} Restored from ${target}. The previous database was kept beside it.`);
  } catch (error) {
    console.error(`${err.bad("✗")} ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

async function cmdRecover(root: string): Promise<void> {
  const result = await recoverProject(root);
  if (!result.damaged) {
    console.log(`${out.good("✓")} The memory database is healthy.`);
    return;
  }
  console.log(`${out.warn("!")} The database was damaged (${result.detail}). It was set aside and rebuilt from the trace: ${result.rebuiltRuns ?? 0} run(s), ${result.rebuiltMemories ?? 0} memory(ies). Pins and rejections were not recoverable.`);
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

async function cmdDashboard(root: string, ...args: string[]): Promise<void> {
  const portIndex = args.indexOf("--port");
  const port = portIndex >= 0 ? Number(args[portIndex + 1]) : undefined;
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) {
    console.error(`${err.bad("✗")} --port needs a number between 1 and 65535.`);
    process.exitCode = 1;
    return;
  }
  if (!(await readState(root)).initialized) {
    console.error(`${err.bad("✗")} Loopmind is not set up in ${root}, so there is nothing to show.`);
    console.error(`Run ${err.accent("loopmind dashboard")} inside the project you work on, or ${err.accent("loopmind init")} to set this one up.`);
    process.exitCode = 1;
    return;
  }

  const started = await startDashboardServer({
    procedureDbPath: join(root, PROCEDURE_DB_FILE),
    tracePath: join(root, TRACE_FILE),
    projectId: root,
    repoRoot: root,
    ...(port !== undefined ? { port } : {}),
  }).catch((error: Error) => {
    console.error(`${err.bad("✗")} ${error.message}`);
    process.exitCode = 1;
    return undefined;
  });
  if (!started) return;
  const { url, close } = started;
  console.log(`Loopmind dashboard running at ${out.accent(url)}`);
  console.log(out.dim("Press Ctrl+C to stop."));
  if (args.includes("--open")) {
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    spawn(opener, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  }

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
  { name: "setup", args: "[--all]", group: "Setup", description: "init + install in one step (--all connects every supported agent)", run: cmdSetup },
  { name: "install", args: "[agent|--all]", group: "Setup", description: "Connect Loopmind to your coding agent", run: cmdInstall },
  { name: "uninstall", group: "Setup", description: "Disconnect Loopmind from your coding agent", run: cmdUninstall },
  { name: "doctor", group: "Setup", description: "Check for setup problems", run: cmdDoctor },
  { name: "pause", group: "Capture", description: "Stop recording agent activity", run: cmdPause },
  { name: "resume", group: "Capture", description: "Start recording again", run: cmdResume },
  { name: "trace show", group: "Capture", description: "List the recorded events", run: cmdTraceShow },
  { name: "synthesize", args: "[--rebuild]", group: "Memory", description: "Turn recorded work into procedures", run: cmdSynthesize },
  { name: "semantic", args: "[on|off]", group: "Memory", description: "Use a local embedding model to match reworded tasks", run: cmdSemantic },
  { name: "recall", args: "[--explain] <task>", group: "Memory", description: "Show the memory the agent would be given for a task", run: cmdRecall },
  { name: "report", args: "[--days 7]", group: "View", description: "Tasks, cost and memory use over a period", run: cmdReport },
  { name: "notes", args: "[--print] [--file CLAUDE.md]", group: "Memory", description: "Write what Loopmind learned into AGENTS.md", run: cmdNotes },
  { name: "procedure list", group: "Memory", description: "List saved procedures", run: cmdProcedureList },
  { name: "procedure show", args: "<id>", group: "Memory", description: "Show a procedure's steps", run: cmdProcedureShow },
  { name: "procedure explain", args: "<id>", group: "Memory", description: "Show why a procedure was saved", run: cmdProcedureExplain },
  { name: "procedure history", args: "<id>", group: "Memory", description: "Show every version of a procedure", run: cmdProcedureHistory },
  { name: "procedure pin", args: "<id>", group: "Memory", description: "Keep a memory in recall even if its code changes", run: cmdProcedurePin },
  { name: "procedure reject", args: "<id>", group: "Memory", description: "Never recall or write this memory again", run: cmdProcedureReject },
  { name: "procedure restore", args: "<id>", group: "Memory", description: "Undo a rejection", run: cmdProcedureRestore },
  { name: "backup", group: "Setup", description: "Save a copy of memories and trace", run: cmdBackup },
  { name: "restore", args: "[folder]", group: "Setup", description: "Put a backup back (latest by default)", run: cmdRestore },
  { name: "recover", group: "Setup", description: "Check the database; rebuild from the trace if damaged", run: cmdRecover },
  { name: "status", group: "View", description: "Show project, capture and agent state", run: cmdStatus },
  { name: "dashboard", args: "[--port N] [--open]", group: "View", description: "See runs and memories in your browser", run: cmdDashboard },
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

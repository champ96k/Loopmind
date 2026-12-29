// Backup, restore and recovery of a project's .loopmind data. The trace is the source of truth: runs and
// memories can be rebuilt from it, so a damaged database costs the pins and rejections, not the history.
import { copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { ProcedureStore } from "@loopmind/procedure-store";
import { syncTraceIntoStore } from "@loopmind/synthesis";

const DIR = ".loopmind";
const DB = join(DIR, "procedures.db");
const TRACE = join(DIR, "traces", "current.jsonl");
const EXTRAS = ["overview.json", "state.json"];

const exists = (path: string) => stat(path).then(() => true, () => false);
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

export async function backupProject(root: string): Promise<string> {
  const target = join(root, DIR, "backups", stamp());
  await mkdir(target, { recursive: true });
  const store = await ProcedureStore.open(join(root, DB));
  try {
    store.backupTo(join(target, "procedures.db"));
  } finally {
    store.close();
  }
  if (await exists(join(root, TRACE))) await copyFile(join(root, TRACE), join(target, "current.jsonl"));
  for (const extra of EXTRAS) if (await exists(join(root, DIR, extra))) await copyFile(join(root, DIR, extra), join(target, extra));
  return target;
}

export async function listBackups(root: string): Promise<string[]> {
  const dir = join(root, DIR, "backups");
  return (await readdir(dir).catch(() => [])).sort().map((name) => join(dir, name));
}

async function moveAside(root: string, suffix: string): Promise<void> {
  for (const ext of ["", "-wal", "-shm"]) {
    const from = join(root, `${DB}${ext}`);
    if (await exists(from)) await rename(from, `${from}.${suffix}`);
  }
}

/** Puts a backup back. The current database is kept next to it, never overwritten. */
export async function restoreProject(root: string, backupDir: string): Promise<void> {
  const source = join(backupDir, "procedures.db");
  if (!(await exists(source))) throw new Error(`No procedures.db in ${backupDir}.`);
  const probe = await ProcedureStore.open(source);
  try {
    const verdict = probe.integrityCheck();
    if (verdict !== "ok") throw new Error(`The backup is damaged (${verdict}); nothing was changed.`);
  } finally {
    probe.close();
  }
  await moveAside(root, `before-restore-${stamp()}`);
  await copyFile(source, join(root, DB));
  if (await exists(join(backupDir, "current.jsonl"))) {
    await mkdir(join(root, DIR, "traces"), { recursive: true });
    await copyFile(join(backupDir, "current.jsonl"), join(root, TRACE));
  }
  for (const extra of EXTRAS) if (await exists(join(backupDir, extra))) await copyFile(join(backupDir, extra), join(root, DIR, extra));
}

export interface RecoveryResult {
  damaged: boolean;
  detail: string;
  rebuiltRuns?: number;
  rebuiltMemories?: number;
}

/** Checks the database and, if it is damaged, sets it aside and rebuilds runs and memories from the trace. */
export async function recoverProject(root: string): Promise<RecoveryResult> {
  let detail = "ok";
  if (await exists(join(root, DB))) {
    try {
      const store = await ProcedureStore.open(join(root, DB));
      try {
        detail = store.integrityCheck();
      } finally {
        store.close();
      }
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    if (detail === "ok") return { damaged: false, detail };
    await moveAside(root, `corrupt-${stamp()}`);
  }
  const store = await ProcedureStore.open(join(root, DB));
  try {
    const result = await syncTraceIntoStore(store, join(root, TRACE), { projectId: root, repoRoot: root });
    return { damaged: detail !== "ok", detail, rebuiltRuns: result.episodeCount, rebuiltMemories: result.promotedCount };
  } finally {
    store.close();
  }
}

export async function removeBackup(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

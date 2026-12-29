// SQLite-backed procedure storage, migrations, and schema.
import { DatabaseSync } from "node:sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Procedure, ProcedureLifecycleState, Run, RunTokenUsage } from "@loopmind/core";
import { runMigrations } from "./migrations.js";

export { runMigrations } from "./migrations.js";

interface ProcedureRow {
  id: string;
  intent: string;
  intent_hash: string;
  project_id: string;
  repo_root: string;
  parameters_json: string;
  steps_json: string;
  files_touched_json: string;
  files_read_json: string;
  changes_json: string;
  dependencies_touched_json: string;
  verification_json: string;
  preconditions_json: string;
  source_trace_refs_json: string;
  trust_json: string;
  lifecycle_state: string;
  version: number;
  supersedes: string | null;
  created_at: string;
  updated_at: string;
}

function rowToProcedure(row: ProcedureRow): Procedure {
  return {
    id: row.id,
    intent: row.intent,
    intentHash: row.intent_hash,
    scope: { projectId: row.project_id, repoRoot: row.repo_root },
    parameters: JSON.parse(row.parameters_json) as string[],
    steps: JSON.parse(row.steps_json) as string[],
    filesTouched: JSON.parse(row.files_touched_json) as string[],
    filesRead: JSON.parse(row.files_read_json) as string[],
    changes: JSON.parse(row.changes_json) as NonNullable<Procedure["changes"]>,
    dependenciesTouched: JSON.parse(row.dependencies_touched_json) as string[],
    verification: JSON.parse(row.verification_json) as Procedure["verification"],
    preconditions: JSON.parse(row.preconditions_json) as Procedure["preconditions"],
    sourceTraceRefs: JSON.parse(row.source_trace_refs_json) as Procedure["sourceTraceRefs"],
    trust: JSON.parse(row.trust_json) as Procedure["trust"],
    lifecycleState: row.lifecycle_state as ProcedureLifecycleState,
    version: row.version,
    ...(row.supersedes ? { supersedes: row.supersedes } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface RunRow {
  id: string;
  project_id: string;
  repo_root: string;
  session_id: string;
  intent: string;
  verification_status: string;
  tool_call_count: number;
  event_count: number;
  token_usage_json: string | null;
  promoted_procedure_id: string | null;
  recalled_procedure_id: string | null;
  source_trace_ref_json: string;
  created_at: string;
}

function rowToRun(row: RunRow): Run {
  return {
    id: row.id,
    scope: { projectId: row.project_id, repoRoot: row.repo_root },
    sessionId: row.session_id,
    intent: row.intent,
    verificationStatus: row.verification_status as Run["verificationStatus"],
    toolCallCount: row.tool_call_count,
    eventCount: row.event_count,
    ...(row.token_usage_json ? { tokenUsage: JSON.parse(row.token_usage_json) as RunTokenUsage } : {}),
    ...(row.promoted_procedure_id ? { promotedProcedureId: row.promoted_procedure_id } : {}),
    ...(row.recalled_procedure_id ? { recalledProcedureId: row.recalled_procedure_id } : {}),
    sourceTraceRef: JSON.parse(row.source_trace_ref_json) as Run["sourceTraceRef"],
    createdAt: row.created_at,
  };
}

export class ProcedureStore {
  private readonly db: DatabaseSync;

  private constructor(db: DatabaseSync) {
    this.db = db;
    runMigrations(this.db);
  }

  /** Opens (creating if needed) a procedure store at the given file path, or ":memory:". */
  static async open(filePath: string): Promise<ProcedureStore> {
    if (filePath !== ":memory:") {
      await mkdir(dirname(filePath), { recursive: true });
    }
    return new ProcedureStore(new DatabaseSync(filePath));
  }

  close(): void {
    this.db.close();
  }

  insert(procedure: Procedure): void {
    this.db
      .prepare(
        `INSERT INTO procedures (
          id, intent, intent_hash, project_id, repo_root,
          parameters_json, steps_json, files_touched_json, files_read_json, changes_json, dependencies_touched_json,
          verification_json, preconditions_json, source_trace_refs_json, trust_json,
          lifecycle_state, version, supersedes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        procedure.id,
        procedure.intent,
        procedure.intentHash,
        procedure.scope.projectId,
        procedure.scope.repoRoot,
        JSON.stringify(procedure.parameters),
        JSON.stringify(procedure.steps),
        JSON.stringify(procedure.filesTouched),
        JSON.stringify(procedure.filesRead ?? []),
        JSON.stringify(procedure.changes ?? []),
        JSON.stringify(procedure.dependenciesTouched),
        JSON.stringify(procedure.verification),
        JSON.stringify(procedure.preconditions),
        JSON.stringify(procedure.sourceTraceRefs),
        JSON.stringify(procedure.trust),
        procedure.lifecycleState,
        procedure.version,
        procedure.supersedes ?? null,
        procedure.createdAt,
        procedure.updatedAt,
      );
  }

  getById(id: string): Procedure | undefined {
    const row = this.db.prepare("SELECT * FROM procedures WHERE id = ?").get(id) as ProcedureRow | undefined;
    return row ? rowToProcedure(row) : undefined;
  }

  findByIntentHash(intentHash: string): Procedure[] {
    const rows = this.db
      .prepare("SELECT * FROM procedures WHERE intent_hash = ? ORDER BY version DESC")
      .all(intentHash) as unknown as ProcedureRow[];
    return rows.map(rowToProcedure);
  }

  listByProject(projectId: string, repoRoot: string): Procedure[] {
    const rows = this.db
      .prepare("SELECT * FROM procedures WHERE project_id = ? AND repo_root = ? ORDER BY created_at DESC")
      .all(projectId, repoRoot) as unknown as ProcedureRow[];
    return rows.map(rowToProcedure);
  }

  list(): Procedure[] {
    const rows = this.db.prepare("SELECT * FROM procedures ORDER BY created_at DESC").all() as unknown as ProcedureRow[];
    return rows.map(rowToProcedure);
  }

  setTrust(id: string, trust: Procedure["trust"]): void {
    this.db.prepare("UPDATE procedures SET trust_json = ? WHERE id = ?").run(JSON.stringify(trust), id);
  }

  setLifecycleState(id: string, state: ProcedureLifecycleState): void {
    this.db
      .prepare("UPDATE procedures SET lifecycle_state = ?, updated_at = ? WHERE id = ?")
      .run(state, new Date().toISOString(), id);
  }

  /**
   * Inserts `next` as a new version and marks `previousId` as superseded.
   * Both changes commit atomically so the store never has two active
   * versions of the same procedure lineage at once.
   */
  supersede(previousId: string, next: Procedure): void {
    this.db.exec("BEGIN;");
    try {
      this.setLifecycleState(previousId, "superseded");
      this.insert(next);
      this.db.exec("COMMIT;");
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  insertRun(run: Run): void {
    this.db
      .prepare(
        `INSERT INTO runs (
          id, project_id, repo_root, session_id, intent, verification_status,
          tool_call_count, event_count, token_usage_json,
          promoted_procedure_id, recalled_procedure_id, source_trace_ref_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.scope.projectId,
        run.scope.repoRoot,
        run.sessionId,
        run.intent,
        run.verificationStatus,
        run.toolCallCount,
        run.eventCount,
        run.tokenUsage ? JSON.stringify(run.tokenUsage) : null,
        run.promotedProcedureId ?? null,
        run.recalledProcedureId ?? null,
        JSON.stringify(run.sourceTraceRef),
        run.createdAt,
      );
  }

  getRunById(id: string): Run | undefined {
    const row = this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
    return row ? rowToRun(row) : undefined;
  }

  listRuns(projectId: string, repoRoot: string): Run[] {
    const rows = this.db
      .prepare("SELECT * FROM runs WHERE project_id = ? AND repo_root = ? ORDER BY created_at DESC")
      .all(projectId, repoRoot) as unknown as RunRow[];
    return rows.map(rowToRun);
  }

  deleteRun(id: string): void {
    this.db.prepare("DELETE FROM runs WHERE id = ?").run(id);
  }
}

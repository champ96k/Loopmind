// SQLite-backed procedure storage, migrations, and schema.
import { DatabaseSync } from "node:sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Procedure, ProcedureLifecycleState } from "@loopmind/core";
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
          parameters_json, steps_json, files_touched_json, dependencies_touched_json,
          verification_json, preconditions_json, source_trace_refs_json, trust_json,
          lifecycle_state, version, supersedes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
}

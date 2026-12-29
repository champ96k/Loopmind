// Ordered, forward-only schema migrations for the procedure store.
import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  version: number;
  up: (db: DatabaseSync) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up: (db) => {
      db.exec(`
        CREATE TABLE procedures (
          id TEXT PRIMARY KEY,
          intent TEXT NOT NULL,
          intent_hash TEXT NOT NULL,
          project_id TEXT NOT NULL,
          repo_root TEXT NOT NULL,
          parameters_json TEXT NOT NULL,
          steps_json TEXT NOT NULL,
          files_touched_json TEXT NOT NULL,
          dependencies_touched_json TEXT NOT NULL,
          verification_json TEXT NOT NULL,
          preconditions_json TEXT NOT NULL,
          source_trace_refs_json TEXT NOT NULL,
          trust_json TEXT NOT NULL,
          lifecycle_state TEXT NOT NULL,
          version INTEGER NOT NULL,
          supersedes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX idx_procedures_intent_hash ON procedures (intent_hash);
        CREATE INDEX idx_procedures_project ON procedures (project_id, repo_root);
        CREATE INDEX idx_procedures_lifecycle ON procedures (lifecycle_state);
      `);
    },
  },
  {
    version: 2,
    up: (db) => {
      db.exec(`
        CREATE TABLE runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          repo_root TEXT NOT NULL,
          session_id TEXT NOT NULL,
          intent TEXT NOT NULL,
          verification_status TEXT NOT NULL,
          tool_call_count INTEGER NOT NULL,
          event_count INTEGER NOT NULL,
          token_usage_json TEXT,
          promoted_procedure_id TEXT,
          recalled_procedure_id TEXT,
          source_trace_ref_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE INDEX idx_runs_project ON runs (project_id, repo_root);
        CREATE INDEX idx_runs_session ON runs (session_id);
        CREATE INDEX idx_runs_created_at ON runs (created_at);
      `);
    },
  },
  {
    version: 3,
    up: (db) => {
      db.exec("ALTER TABLE procedures ADD COLUMN files_read_json TEXT NOT NULL DEFAULT '[]';");
    },
  },
  {
    version: 4,
    up: (db) => {
      db.exec("ALTER TABLE procedures ADD COLUMN changes_json TEXT NOT NULL DEFAULT '[]';");
    },
  },
  {
    version: 5,
    up: (db) => {
      db.exec("ALTER TABLE runs ADD COLUMN files_json TEXT NOT NULL DEFAULT '[]';");
      db.exec(`
        CREATE TABLE lifecycle_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          procedure_id TEXT NOT NULL,
          from_state TEXT NOT NULL,
          to_state TEXT NOT NULL,
          reason TEXT NOT NULL,
          at TEXT NOT NULL
        );
        CREATE INDEX idx_lifecycle_log_procedure ON lifecycle_log (procedure_id);
      `);
    },
  },
];

/** Runs all migrations newer than the database's current user_version, in order. */
export function runMigrations(db: DatabaseSync): void {
  db.exec("PRAGMA journal_mode = WAL;");
  const row = db.prepare("PRAGMA user_version;").get() as { user_version: number };
  const currentVersion = row.user_version;

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    db.exec("BEGIN;");
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version};`);
      db.exec("COMMIT;");
    } catch (error) {
      db.exec("ROLLBACK;");
      throw error;
    }
  }
}

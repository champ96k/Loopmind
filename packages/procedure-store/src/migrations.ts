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

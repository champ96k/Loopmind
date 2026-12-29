// Checks that the code a procedure was learned from is still what the procedure expects.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Procedure, ProcedurePrecondition } from "./index.js";

export interface PreconditionCheck {
  ok: boolean;
  failed: ProcedurePrecondition[];
}

function abs(repoRoot: string, path: string): string {
  return isAbsolute(path) ? path : join(repoRoot, path);
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Declared dependencies of the project, name -> version range, from package.json. Empty when there is none. */
export function declaredDependencies(repoRoot: string): Map<string, string> {
  const text = readText(join(repoRoot, "package.json"));
  const result = new Map<string, string>();
  if (text === undefined) return result;
  try {
    const json = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
    for (const group of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const [name, version] of Object.entries(json[group] ?? {})) result.set(name, version);
    }
  } catch {
    // An unreadable package.json is treated as having no declared dependencies.
  }
  return result;
}

/** Value of a `pattern_present` precondition: the file must still contain at least one of the snippets. */
export function patternPrecondition(file: string, snippets: string[]): ProcedurePrecondition {
  return { kind: "pattern_present", value: JSON.stringify({ file, any: snippets }) };
}

function holds(precondition: ProcedurePrecondition, repoRoot: string): boolean {
  const { kind, value } = precondition;
  switch (kind) {
    case "path_exists":
      return existsSync(abs(repoRoot, value));
    case "pattern_present": {
      try {
        const { file, any } = JSON.parse(value) as { file: string; any: string[] };
        const text = readText(abs(repoRoot, file));
        return text !== undefined && any.some((snippet) => text.includes(snippet));
      } catch {
        return true; // A malformed precondition cannot be judged, so it does not suppress.
      }
    }
    case "dependency_present":
      return declaredDependencies(repoRoot).has(value);
    case "dependency_version": {
      const at = value.lastIndexOf("@");
      if (at <= 0) return true;
      return declaredDependencies(repoRoot).get(value.slice(0, at)) === value.slice(at + 1);
    }
    case "file_hash": {
      const [file, hash] = value.split("#");
      const text = file && hash ? readText(abs(repoRoot, file)) : undefined;
      return text !== undefined && createHash("sha256").update(text).digest("hex") === hash;
    }
    default:
      // command_exists, config_key_exists, repo_identity are recorded but not judged here.
      return true;
  }
}

/** Which of a procedure's preconditions no longer hold in the project at `repoRoot`. */
export function checkPreconditions(procedure: Pick<Procedure, "preconditions" | "filesTouched">, repoRoot: string): PreconditionCheck {
  const declared = procedure.preconditions;
  // Procedures stored before preconditions existed still need their edited files to be there.
  const implied: ProcedurePrecondition[] =
    declared.length === 0 ? procedure.filesTouched.map((value) => ({ kind: "path_exists" as const, value })) : [];
  const failed = [...declared, ...implied].filter((p) => !holds(p, repoRoot));
  return { ok: failed.length === 0, failed };
}

/** Preconditions to record for a new procedure: its files, the code patterns it changed, the dependencies it relies on. */
export function buildPreconditions(
  filesTouched: string[],
  changes: Array<{ file: string; from: string; to: string }>,
  dependencies: string[],
  repoRoot: string,
): ProcedurePrecondition[] {
  const result: ProcedurePrecondition[] = filesTouched.map((value) => ({ kind: "path_exists" as const, value }));
  for (const change of changes) {
    if (change.from.trim() === "" && change.to.trim() === "") continue;
    result.push(patternPrecondition(change.file, [change.from, change.to].filter((s) => s.trim() !== "")));
  }
  const declared = declaredDependencies(repoRoot);
  for (const name of dependencies) {
    const version = declared.get(name);
    if (version !== undefined) result.push({ kind: "dependency_version", value: `${name}@${version}` });
  }
  return result;
}

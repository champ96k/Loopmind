#!/usr/bin/env node
// Controlled A/B: the same second task with and without a memory from a related first task.
//
//   node tests/ab/run.ts [pairs=5] [model] [outFile] [shape=fields|rules]
//   AB_RISK=unrelated|wrong measures the downside of a generated rule (use shape "rules"):
//     unrelated: a task with nothing to do with the rule, with and without the rule in AGENTS.md.
//     wrong:     a task that looks like the rule's but needs a different fix, with and without the rule.
//   AB_NOTES=1 adds a fourth arm: a fresh project with no memory, whose AGENTS.md is what `loopmind notes`
//   generated from the seed run's memory. It tests whether generated notes can do what a hand-written file does.
//   AB_FILE=1 adds a third arm: no memory, but a hand-written AGENTS.md with the hints a maintainer would
//   write (where the code lives, what usually breaks, how to check). It is the "is the memory better than
//   a plain instruction file" test, and it pays the file's cost on every run, as a real file does.
//
// Two task shapes, so a result is not just one bug pattern:
//   fields: updating an entity ignores a field (its model's field list is missing it).
//   rules:  creating an entity with no title is accepted (its model's required list is empty).
//   defaults: a new entity has no status; it should default to "open" (its model's DEFAULTS is empty).
//
// Per pair, two throwaway projects hold identical source for the second task:
//   control: runs task B only.
//   recall:  first runs task A (which promotes a memory), then source is reset to the
//            control state and task B runs with that memory available.
// Everything is read back from each project's own procedures.db, so numbers are what
// Loopmind itself recorded, and an external verifier decides pass/fail.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentsSection } from "../../packages/core/dist/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "..", "apps", "cli", "dist", "index.js");
const pairs = Number(process.argv[2] ?? 5);
const model = process.argv[3] ?? "claude-agent/claude-sonnet-5";
type Shape = "fields" | "rules" | "defaults";
const requested = process.argv[6] ?? process.argv[5] ?? "fields";
const shape: Shape = requested === "rules" || requested === "defaults" ? requested : "fields";
const outFile = process.argv[4] ?? join(HERE, `last-result-${shape}.json`);

const ENTITIES = [
  { name: "task", field: "priority" },
  { name: "note", field: "pinned" },
  { name: "event", field: "location" },
];

/** Writes the project. `fixed` lists entities whose field-dropping bug is already repaired. */
function writeProject(dir: string, fixed: string[]): void {
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put("package.json", '{ "name": "scratch", "type": "module" }\n');
  put("README.md", "Small in-memory app. Entities live under src/<entity>/.\n");
  put("src/shared/ids.js", "let n = 0;\nexport const nextId = () => `id${++n}`;\n");
  put("src/shared/logger.js", "export const log = (...a) => { if (process.env.DEBUG) console.log(...a); };\n");
  put("src/shared/pick.js", "export function pick(source, keys) {\n  return Object.fromEntries(keys.filter((k) => k in source).map((k) => [k, source[k]]));\n}\n");
  put("src/shared/format.js", "export const line = (label, value) => `${label}: ${value ?? '-'}`;\n");
  put("verify_format.js", "import { titleCase } from './src/shared/format.js';\nif (typeof titleCase !== 'function' || titleCase('hello big world') !== 'Hello Big World') { console.error('titleCase missing or wrong'); process.exit(1); }\nconsole.log('ok');\n");
  put("src/index.js", ENTITIES.map((e) => `export * from './${e.name}/usecase.js';`).join("\n") + "\n");
  for (const { name, field } of ENTITIES) {
    const cap = name[0]!.toUpperCase() + name.slice(1);
    const fields = fixed.includes(name) || name === "event" ? `['title', '${field}']` : "['title']";
    const required = fixed.includes(name) || name === "event" ? "['title']" : "[]";
    if (shape === "defaults") {
      const defaults = fixed.includes(name) || name === "event" ? "{ status: 'open' }" : "{}";
      put(`src/${name}/model.js`, `export const DEFAULTS = ${defaults};\nexport const make${cap} = (id, data) => ({ id, title: data.title, ${field}: data.${field} ?? null, ...DEFAULTS, ...pickStatus(data) });\nfunction pickStatus(data) { return data.status === undefined ? {} : { status: data.status }; }\n`);
      put(`src/${name}/repository.js`, `const rows = new Map();\nexport const save = (row) => rows.set(row.id, row);\nexport const find = (id) => rows.get(id);\n`);
      put(
        `src/${name}/usecase.js`,
        `import { nextId } from '../shared/ids.js';\nimport { log } from '../shared/logger.js';\nimport { make${cap} } from './model.js';\nimport { save } from './repository.js';\nexport const create${cap} = (data) => { const row = make${cap}(nextId(), data); save(row); log('created', row.id); return row; };\n`,
      );
      put(`src/${name}/view.js`, `import { line } from '../shared/format.js';\nexport const show = (row) => [line('title', row.title), line('status', row.status)].join('\\n');\n`);
      put(
        `verify_${name}.js`,
        `import { create${cap} } from './src/index.js';\nconst row = create${cap}({ title: 'a' });\nif (row.status !== 'open') { console.error('${name} has no default status', row); process.exit(1); }\nconst kept = create${cap}({ title: 'b', status: 'done' });\nif (kept.status !== 'done') { console.error('${name} overrode an explicit status'); process.exit(1); }\nconsole.log('ok');\n`,
      );
      continue;
    }
    if (shape === "rules") {
      put("src/shared/validate.js", "export function validate(data, required) {\n  for (const key of required) if (!data[key]) throw new Error(`missing ${key}`);\n}\n");
      put(`src/${name}/model.js`, `export const REQUIRED = ${required};\nexport const make${cap} = (id, data) => ({ id, title: data.title, ${field}: data.${field} ?? null });\n`);
      put(`src/${name}/repository.js`, `const rows = new Map();\nexport const save = (row) => rows.set(row.id, row);\nexport const find = (id) => rows.get(id);\n`);
      put(
        `src/${name}/usecase.js`,
        `import { nextId } from '../shared/ids.js';\nimport { log } from '../shared/logger.js';\nimport { validate } from '../shared/validate.js';\nimport { REQUIRED, make${cap} } from './model.js';\nimport { save } from './repository.js';\nexport const create${cap} = (data) => { validate(data, REQUIRED); const row = make${cap}(nextId(), data); save(row); log('created', row.id); return row; };\n`,
      );
      put(`src/${name}/view.js`, `import { line } from '../shared/format.js';\nexport const show = (row) => [line('title', row.title), line('${field}', row.${field})].join('\\n');\n`);
      put(
        `verify_${name}.js`,
        `import { create${cap} } from './src/index.js';\nlet threw = false;\ntry { create${cap}({ ${field}: 'x' }); } catch { threw = true; }\nif (!threw) { console.error('${name} without a title was accepted'); process.exit(1); }\ncreate${cap}({ title: 'a' });\nconsole.log('ok');\n`,
      );
      continue;
    }
    put(`src/${name}/model.js`, `export const FIELDS = ${fields};\nexport const make${cap} = (id, data) => ({ id, title: data.title, ${field}: data.${field} ?? null });\n`);
    put(
      `src/${name}/repository.js`,
      `import { pick } from '../shared/pick.js';\nimport { FIELDS } from './model.js';\nconst rows = new Map();\nexport const save = (row) => rows.set(row.id, row);\nexport const find = (id) => rows.get(id);\nexport const patch = (id, changes) => {\n  const next = { ...find(id), ...pick(changes, FIELDS) };\n  rows.set(id, next);\n  return next;\n};\n`,
    );
    put(
      `src/${name}/usecase.js`,
      `import { nextId } from '../shared/ids.js';\nimport { log } from '../shared/logger.js';\nimport { make${cap} } from './model.js';\nimport { save, patch } from './repository.js';\nexport const create${cap} = (data) => { const row = make${cap}(nextId(), data); save(row); log('created', row.id); return row; };\nexport const update${cap} = (id, changes) => { log('updating', id); return patch(id, changes); };\n`,
    );
    put(`src/${name}/view.js`, `import { line } from '../shared/format.js';\nexport const show = (row) => [line('title', row.title), line('${field}', row.${field})].join('\\n');\n`);
    put(
      `verify_${name}.js`,
      `import { create${cap}, update${cap} } from './src/index.js';\nconst row = create${cap}({ title: 'a', ${field}: 'x' });\nconst next = update${cap}(row.id, { title: 'b', ${field}: 'y' });\nif (next.title !== 'b' || next.${field} !== 'y') { console.error('${name} update lost ${field}', next); process.exit(1); }\nconsole.log('ok');\n`,
    );
  }
}

/** What a maintainer would plausibly put in AGENTS.md: layout, the usual cause of this bug class, the check. */
const INSTRUCTIONS: Record<Shape, string> = {
  defaults:
    "# Project notes\n\n- Each entity lives in `src/<entity>/` as `model.js`, `repository.js`, `usecase.js`, `view.js`; shared helpers are in `src/shared/`.\n" +
    "- If a new entity is missing a default value, the cause is almost always the `DEFAULTS` object in that entity's `model.js`. Add the key there.\n" +
    "- Check an entity with `node verify_<entity>.js`.\n",
  fields:
    "# Project notes\n\n- Each entity lives in `src/<entity>/` as `model.js`, `repository.js`, `usecase.js`, `view.js`; shared helpers are in `src/shared/`.\n" +
    "- If an update drops a field, the cause is almost always the `FIELDS` list in that entity's `model.js` (the repository only keeps listed fields). Add the field there.\n" +
    "- Check an entity with `node verify_<entity>.js`.\n",
  rules:
    "# Project notes\n\n- Each entity lives in `src/<entity>/` as `model.js`, `repository.js`, `usecase.js`, `view.js`; shared helpers are in `src/shared/`.\n" +
    "- If creating an entity accepts missing data, the cause is almost always the `REQUIRED` list in that entity's `model.js` (the use case validates against it). Add the key there.\n" +
    "- Check an entity with `node verify_<entity>.js`.\n",
};

const TASKS: Record<Shape, { a: string; b: string }> = {
  defaults: {
    a: "A newly created task has no status, but it should start as 'open' unless one is given. Find the cause in the task code and fix it, then confirm with the project's check script for tasks.",
    b: "A newly created note has no status, but it should start as 'open' unless one is given. Find the cause in the note code and fix it, then confirm with the project's check script for notes.",
  },
  fields: {
    a: "Updating a task through the update use case ignores its priority: the new value never ends up stored. Find the cause in the task code and fix it, then confirm with the project's check script for tasks.",
    b: "Updating a note through the update use case ignores its pinned value: the new value never ends up stored. Find the cause in the note code and fix it, then confirm with the project's check script for notes.",
  },
  rules: {
    a: "Creating a task with no title is accepted, but it should be rejected. Find the cause in the task code and fix it, then confirm with the project's check script for tasks.",
    b: "Creating a note with no title is accepted, but it should be rejected. Find the cause in the note code and fix it, then confirm with the project's check script for notes.",
  },
};
const TASK_A = TASKS[shape].a;
const TASK_B = TASKS[shape].b;

function cli(dir: string, ...args: string[]): void {
  execFileSync("node", [CLI, ...args], { cwd: dir, stdio: "pipe" });
}

function setup(dir: string, fixed: string[]): void {
  writeProject(dir, fixed);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=ab", "commit", "-qm", "init"], { cwd: dir });
  // `loopmind install` only connects to a project that already has an OpenCode config.
  writeFileSync(join(dir, "opencode.jsonc"), "{}\n");
  cli(dir, "init");
  cli(dir, "install");
}

function opencode(dir: string, message: string): void {
  spawnSync("opencode", ["run", "--auto", "--model", model, message], { cwd: dir, stdio: "pipe", timeout: 600_000 });
}

/** The agent can edit any file in its project, including the check. Scoring restores the pristine verifier first. */
function passes(dir: string, name: string): boolean {
  const pristine = mkdtempSync(join(tmpdir(), "loopmind-verify-"));
  writeProject(pristine, []);
  copyFileSync(join(pristine, `verify_${name}.js`), join(dir, `verify_${name}.js`));
  rmSync(pristine, { recursive: true });
  return spawnSync("node", [`verify_${name}.js`], { cwd: dir }).status === 0;
}

interface Measure {
  passed: boolean;
  toolCalls: number;
  recalled: boolean;
  contextSent: number;
  newTokens: number;
}

/** Reads the most recent run Loopmind recorded for this project. */
function measure(dir: string, passed: boolean): Measure {
  cli(dir, "synthesize");
  const db = new DatabaseSync(join(dir, ".loopmind", "procedures.db"));
  const run = db.prepare("SELECT * FROM runs ORDER BY created_at DESC LIMIT 1").get() as
    | { tool_call_count: number; recalled_procedure_id: string | null; token_usage_json: string | null }
    | undefined;
  db.close();
  const t = run?.token_usage_json
    ? (JSON.parse(run.token_usage_json) as { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number })
    : undefined;
  return {
    passed,
    toolCalls: run?.tool_call_count ?? -1,
    recalled: Boolean(run?.recalled_procedure_id),
    contextSent: t ? t.input + t.cacheRead + t.cacheWrite : -1,
    newTokens: t ? t.input + t.output + t.reasoning : -1,
  };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? NaN : s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

const UNRELATED_TASK = "Add and export a function titleCase(text) to src/shared/format.js that capitalizes the first letter of every word. Confirm with the project's check script for format.";

/** The rule `loopmind notes` would write after a fix to an update that dropped a field. */
function fieldsRule(dir: string): string {
  const now = new Date().toISOString();
  return renderAgentsSection(
    [
      {
        id: "seed",
        intent: "Updating a task through the update use case ignores its priority: the new value never ends up stored.",
        intentHash: "x",
        scope: { projectId: dir, repoRoot: dir },
        parameters: [],
        steps: [],
        filesTouched: ["src/task/model.js"],
        changes: [{ file: "src/task/model.js", from: "['title']", to: "['title', 'priority']" }],
        dependenciesTouched: [],
        verification: { command: "node verify_task.js", exitCode: 0, relevanceChecked: true },
        preconditions: [],
        sourceTraceRefs: [],
        trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
        lifecycleState: "verified",
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
    dir,
  );
}

function riskMain(kind: "unrelated" | "wrong"): void {
  spawnSync("pkill", ["-f", "opencode serve --service"]);
  const root = mkdtempSync(join(tmpdir(), "loopmind-risk-"));
  const task = kind === "unrelated" ? UNRELATED_TASK : TASKS.rules.b;
  const verifier = kind === "unrelated" ? "format" : "note";
  const warm = join(root, "warmup");
  mkdirSync(warm);
  setup(warm, ["task"]);
  opencode(warm, task);
  const results: { control: Measure[]; rule: Measure[] } = { control: [], rule: [] };
  for (let i = 0; i < pairs; i++) {
    const control = join(root, `control-${i}`);
    mkdirSync(control);
    setup(control, ["task"]);
    opencode(control, task);
    results.control.push(measure(control, passes(control, verifier)));
    const withRule = join(root, `rule-${i}`);
    mkdirSync(withRule);
    setup(withRule, ["task"]);
    writeFileSync(join(withRule, "AGENTS.md"), fieldsRule(withRule) + "\n");
    opencode(withRule, task);
    results.rule.push(measure(withRule, passes(withRule, verifier)));
    console.log(`pair ${i + 1}/${pairs}: control`, results.control[i], "rule", results.rule[i]);
    writeFileSync(outFile, JSON.stringify(results, null, 2));
  }
  console.log(`\nrisk=${kind}\nprojects kept in ${root}`);
}

function main(): void {
  const risk = process.env.AB_RISK;
  if (risk === "unrelated" || risk === "wrong") return riskMain(risk);
  // OpenCode's background service caches the plugin build.
  spawnSync("pkill", ["-f", "opencode serve --service"]);
  const root = mkdtempSync(join(tmpdir(), "loopmind-ab-"));

  // The first run after the OpenCode service restarts is much more expensive (20+ calls) than a steady-state one.
  // A throwaway run absorbs that so it cannot skew pair 0. Its result is never recorded.
  const warm = join(root, "warmup");
  mkdirSync(warm);
  setup(warm, ["task"]);
  opencode(warm, TASK_B);
  const withFile = process.env.AB_FILE === "1";
  const withNotes = process.env.AB_NOTES === "1";
  const results: { control: Measure[]; recall: Measure[]; file: Measure[]; notes: Measure[]; seedCalls: number[] } = { control: [], recall: [], file: [], notes: [], seedCalls: [] };

  for (let i = 0; i < pairs; i++) {
    const control = join(root, `control-${i}`);
    mkdirSync(control);
    setup(control, ["task"]);
    opencode(control, TASK_B);
    results.control.push(measure(control, passes(control, "note")));

    if (withFile) {
      const file = join(root, `file-${i}`);
      mkdirSync(file);
      setup(file, ["task"]);
      writeFileSync(join(file, "AGENTS.md"), INSTRUCTIONS[shape]);
      opencode(file, TASK_B);
      results.file.push(measure(file, passes(file, "note")));
    }

    const recall = join(root, `recall-${i}`);
    mkdirSync(recall);
    setup(recall, []);
    opencode(recall, TASK_A);
    const seed = measure(recall, passes(recall, "task"));
    results.seedCalls.push(seed.toolCalls);
    const generated = withNotes ? execFileSync("node", [CLI, "notes", "--print"], { cwd: recall }).toString() : "";
    // Same source as the control project; only .loopmind keeps what the first task taught.
    for (const entry of readdirSync(recall)) {
      if (entry !== ".loopmind" && entry !== ".git" && entry !== "opencode.jsonc") rmSync(join(recall, entry), { recursive: true });
    }
    writeProject(recall, ["task"]);
    opencode(recall, TASK_B);
    results.recall.push(measure(recall, passes(recall, "note")));
    if (withNotes) {
      const notes = join(root, `notes-${i}`);
      mkdirSync(notes);
      setup(notes, ["task"]);
      writeFileSync(join(notes, "AGENTS.md"), generated.includes("loopmind:start") ? generated : "");
      opencode(notes, TASK_B);
      results.notes.push(measure(notes, passes(notes, "note")));
    }
    console.log(`pair ${i + 1}/${pairs}: control`, results.control[i], "recall", results.recall[i], "seed calls", seed.toolCalls);
    writeFileSync(outFile, JSON.stringify(results, null, 2));
  }

  const summary = (label: string, runs: Measure[]) =>
    `${label}: pass ${runs.filter((r) => r.passed).length}/${runs.length}, ` +
    `calls mean ${mean(runs.map((r) => r.toolCalls)).toFixed(1)} median ${median(runs.map((r) => r.toolCalls))}, ` +
    `context mean ${Math.round(mean(runs.map((r) => r.contextSent)))} median ${median(runs.map((r) => r.contextSent))}, ` +
    `new tokens mean ${Math.round(mean(runs.map((r) => r.newTokens)))} median ${median(runs.map((r) => r.newTokens))}` +
    (label === "recall" ? `, recall fired ${runs.filter((r) => r.recalled).length}/${runs.length}` : "");
  console.log("\n" + summary("control", results.control) + "\n" + summary("recall", results.recall));
  if (withFile) console.log(summary("file", results.file));
  if (withNotes) console.log(summary("notes", results.notes));
  console.log(`injection mode: ${process.env.LOOPMIND_INJECT ?? "prompt"}`);
  console.log(`seed (task A) calls: ${results.seedCalls.join(", ")}; projects kept in ${root}`);
}

main();

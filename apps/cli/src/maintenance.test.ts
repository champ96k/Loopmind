import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hashIntent, type Procedure } from "@loopmind/core";
import { ProcedureStore } from "@loopmind/procedure-store";
import { backupProject, listBackups, recoverProject, restoreProject } from "./maintenance.js";

function procedure(root: string, id: string): Procedure {
  const now = new Date().toISOString();
  return {
    id, intent: "fix the widget", intentHash: hashIntent("fix the widget"), scope: { projectId: root, repoRoot: root },
    parameters: [], steps: ["Run `pnpm test`."], filesTouched: [], dependenciesTouched: [],
    verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true }, preconditions: [], sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified", version: 1, createdAt: now, updatedAt: now,
  };
}

async function project(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "maint-"));
  mkdirSync(join(root, ".loopmind", "traces"), { recursive: true });
  writeFileSync(join(root, ".loopmind", "traces", "current.jsonl"), "");
  const store = await ProcedureStore.open(join(root, ".loopmind", "procedures.db"));
  store.insert(procedure(root, "m1"));
  store.close();
  return root;
}

describe("backup and restore", () => {
  it("restores what a backup held after the live data changed", async () => {
    const root = await project();
    const backup = await backupProject(root);
    expect(await listBackups(root)).toEqual([backup]);

    const store = await ProcedureStore.open(join(root, ".loopmind", "procedures.db"));
    store.insert(procedure(root, "m2"));
    store.close();

    await restoreProject(root, backup);
    const after = await ProcedureStore.open(join(root, ".loopmind", "procedures.db"));
    expect(after.list().map((p) => p.id)).toEqual(["m1"]);
    after.close();
  });

  it("refuses a damaged backup and leaves the live data alone", async () => {
    const root = await project();
    const backup = await backupProject(root);
    writeFileSync(join(backup, "procedures.db"), "this is not a database");
    await expect(restoreProject(root, backup)).rejects.toThrow();
    const store = await ProcedureStore.open(join(root, ".loopmind", "procedures.db"));
    expect(store.list()).toHaveLength(1);
    store.close();
  });
});

describe("recoverProject", () => {
  it("leaves a healthy database alone", async () => {
    const root = await project();
    expect(await recoverProject(root)).toMatchObject({ damaged: false });
  });

  it("sets a corrupt database aside and rebuilds from the trace", async () => {
    const root = await project();
    const event = (id: string, eventType: string, extra: object = {}) =>
      JSON.stringify({ schemaVersion: 1, eventId: id, provider: "opencode", sessionId: "s1", projectId: "", repoRoot: root, timestamp: "2026-12-29T10:00:00.000Z", eventType, payload: {}, capturePolicyVersion: 1, ...extra });
    writeFileSync(
      join(root, ".loopmind", "traces", "current.jsonl"),
      [
        event("a", "prompt", { payload: { text: "fix the widget bug" } }),
        event("b", "tool_call", { toolName: "edit", payload: { file: "w.js" } }),
        event("c", "tool_call", { toolName: "shell", arguments: { command: "pnpm test" } }),
        event("d", "tool_result", { toolName: "shell", exitCode: 0, resultStatus: "success" }),
      ].join("\n") + "\n",
    );
    writeFileSync(join(root, ".loopmind", "procedures.db"), "garbage that is not sqlite");

    const result = await recoverProject(root);
    expect(result.damaged).toBe(true);
    expect(result.rebuiltRuns).toBe(1);
    const store = await ProcedureStore.open(join(root, ".loopmind", "procedures.db"));
    expect(store.listRuns(root, root)).toHaveLength(1);
    store.close();
    expect(readFileSync(join(root, ".loopmind", "procedures.db.corrupt-" + (await import("node:fs")).readdirSync(join(root, ".loopmind")).find((n) => n.includes("corrupt"))!.split("corrupt-")[1]!)).length).toBeGreaterThan(0);
  });
});

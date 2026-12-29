import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProcedureStore } from "@loopmind/procedure-store";
import type { Procedure, Run } from "@loopmind/core";
import { startDashboardServer } from "./server.js";

const SCOPE = { projectId: "proj", repoRoot: "/r" };

function makeProcedure(overrides: Partial<Procedure> = {}): Procedure {
  const now = new Date().toISOString();
  return {
    id: "p1",
    intent: "fix the bug",
    intentHash: "hash1",
    scope: SCOPE,
    parameters: [],
    steps: ["Run `pnpm test`."],
    filesTouched: ["a.ts"],
    dependenciesTouched: [],
    verification: { command: "pnpm test", exitCode: 0, relevanceChecked: true },
    preconditions: [],
    sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified",
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "r1",
    scope: SCOPE,
    sessionId: "ses_1",
    intent: "fix the bug",
    verificationStatus: "verified",
    toolCallCount: 3,
    eventCount: 7,
    sourceTraceRef: { traceFilePath: "/trace.jsonl", eventIds: ["e1"] },
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("dashboard server", () => {
  let dbDir: string;
  let dbPath: string;
  let handle: { url: string; close: () => void };

  beforeEach(async () => {
    dbDir = mkdtempSync(join(tmpdir(), "loopmind-dashboard-test-"));
    dbPath = join(dbDir, "procedures.db");

    const store = await ProcedureStore.open(dbPath);
    store.insert(makeProcedure());
    store.insertRun(makeRun({ promotedProcedureId: "p1" }));
    store.close();

    handle = await startDashboardServer({
      procedureDbPath: dbPath,
      tracePath: join(dbDir, "nonexistent-trace.jsonl"),
      ...SCOPE,
    });
  });

  afterEach(() => {
    handle.close();
    rmSync(dbDir, { recursive: true, force: true });
  });

  it("refuses requests addressed to any other host name (DNS rebinding)", async () => {
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(`${handle.url}/api/runs`, { headers: { Host: "evil.example" } }, (res) => resolve(res.statusCode ?? 0));
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  it("says plainly when the port is taken", async () => {
    const port = Number(new URL(handle.url).port);
    await expect(startDashboardServer({ procedureDbPath: dbPath, tracePath: join(dbDir, "t.jsonl"), port, ...SCOPE })).rejects.toThrow(/already in use/);
  });

  it("GET /api/runs returns runs scoped to the project", async () => {
    const res = await fetch(`${handle.url}/api/runs`);
    const runs = (await res.json()) as Run[];
    expect(res.status).toBe(200);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.intent).toBe("fix the bug");
  });

  it("GET /api/runs/:id returns one run", async () => {
    const res = await fetch(`${handle.url}/api/runs/r1`);
    const run = (await res.json()) as Run;
    expect(res.status).toBe(200);
    expect(run.promotedProcedureId).toBe("p1");
  });

  it("GET /api/runs/:id 404s for an unknown id", async () => {
    const res = await fetch(`${handle.url}/api/runs/missing`);
    expect(res.status).toBe(404);
  });

  it("GET /api/procedures returns procedures scoped to the project", async () => {
    const res = await fetch(`${handle.url}/api/procedures`);
    const procedures = (await res.json()) as Procedure[];
    expect(res.status).toBe(200);
    expect(procedures).toHaveLength(1);
    expect(procedures[0]?.id).toBe("p1");
  });

  it("GET /api/procedures/:id returns one procedure", async () => {
    const res = await fetch(`${handle.url}/api/procedures/p1`);
    const procedure = (await res.json()) as Procedure;
    expect(res.status).toBe(200);
    expect(procedure.steps).toEqual(["Run `pnpm test`."]);
  });

  it("serves the static index page", async () => {
    const res = await fetch(`${handle.url}/`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("Loopmind");
  });

  it("GET /api/project names the project being shown", async () => {
    const res = await fetch(`${handle.url}/api/project`);
    expect(await res.json()).toEqual({ path: "/r" });
  });
});

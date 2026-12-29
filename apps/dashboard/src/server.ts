#!/usr/bin/env node
// Local-only HTTP server exposing a Runs/Memories dashboard over the procedure store.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderProcedureNote, type Run } from "@loopmind/core";
import { ProcedureStore } from "@loopmind/procedure-store";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { readTrace } from "@loopmind/trace-store";
import { computeHomeStats, computeRunComparisons } from "./comparisons.js";
import { computeSavings } from "./savings.js";
import { deriveDisplaySteps } from "./steps.js";
import { countStepsUsed, whyThisMemory } from "./memory-usage.js";

function countRecalls(runs: Run[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const run of runs) {
    if (!run.recalledProcedureId) continue;
    counts.set(run.recalledProcedureId, (counts.get(run.recalledProcedureId) ?? 0) + 1);
  }
  return counts;
}

const STATIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

function sendJson(res: import("node:http").ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(payload);
}

async function serveStatic(res: import("node:http").ServerResponse, pathname: string): Promise<void> {
  const relative = pathname === "/" ? "/index.html" : pathname;
  const filePath = join(STATIC_DIR, relative);
  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const content = await readFile(filePath);
    const type = CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    res.end(content);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

export { computeSavings } from "./savings.js";

export interface DashboardServerOptions {
  procedureDbPath: string;
  /** Path to the current trace file; synced into the store before every API request so the dashboard never needs a separate manual `synthesize` step. */
  tracePath: string;
  projectId: string;
  repoRoot: string;
  port?: number;
}

export async function startDashboardServer(options: DashboardServerOptions): Promise<{ url: string; close: () => void }> {
  const store = await ProcedureStore.open(options.procedureDbPath);
  const scope = { projectId: options.projectId, repoRoot: options.repoRoot };

  const server = createServer((req, res) => {
    // Only answer requests addressed to this machine, so a web page cannot reach the dashboard by DNS rebinding.
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "[::1]") {
      res.writeHead(403).end("Forbidden");
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");

    void (async () => {
      if (url.pathname.startsWith("/api/")) {
        await syncTraceIntoStore(store, options.tracePath, scope).catch(() => {
          // A missing or unreadable trace file is not an error here — just
          // means nothing new to show yet. readTrace already treats a
          // missing file as zero events; this guards actual I/O failures.
        });
      }

      if (url.pathname === "/api/project") {
        sendJson(res, 200, { path: options.repoRoot });
        return;
      }

      if (url.pathname === "/api/runs") {
        const runs = store.listRuns(options.projectId, options.repoRoot);
        const comparisons = computeRunComparisons(runs);
        const report = computeSavings(runs, store.listByProject(options.projectId, options.repoRoot));
        const savings = new Map(report.items.map((item) => [item.runId, item]));
        const skipped = new Map(report.skipped.map((s) => [s.runId, s.reason]));
        const withComparisons = runs.map((run) => ({
          ...run,
          comparison: comparisons.get(run.id) ?? {},
          saving: savings.get(run.id) ?? null,
          savingSkipped: skipped.get(run.id) ?? null,
        }));
        sendJson(res, 200, withComparisons);
        return;
      }

      if (url.pathname === "/api/savings") {
        const runs = store.listRuns(options.projectId, options.repoRoot);
        sendJson(res, 200, computeSavings(runs, store.listByProject(options.projectId, options.repoRoot)));
        return;
      }

      if (url.pathname === "/api/home-stats") {
        const runs = store.listRuns(options.projectId, options.repoRoot);
        const comparisons = computeRunComparisons(runs);
        sendJson(res, 200, computeHomeStats(runs, comparisons));
        return;
      }

      const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (runMatch?.[1]) {
        const run = store.getRunById(runMatch[1]);
        if (!run) {
          sendJson(res, 404, { error: "Run not found" });
          return;
        }
        const comparisons = computeRunComparisons(store.listRuns(options.projectId, options.repoRoot));
        const { events: traceEvents } = await readTrace(run.sourceTraceRef.traceFilePath);
        const eventIdSet = new Set(run.sourceTraceRef.eventIds);
        const runEvents = traceEvents.filter((e) => eventIdSet.has(e.eventId));
        const steps = deriveDisplaySteps(runEvents);

        let recall: { why: string[]; usage: { usedSteps: number; totalSteps: number } } | undefined;
        if (run.recalledProcedureId) {
          const recalledProcedure = store.getById(run.recalledProcedureId);
          if (recalledProcedure) {
            recall = {
              why: whyThisMemory(run.intent, recalledProcedure.intent).sharedWords,
              usage: countStepsUsed(recalledProcedure, runEvents),
            };
          }
        }

        sendJson(res, 200, { ...run, comparison: comparisons.get(run.id) ?? {}, steps, ...(recall ? { recall } : {}) });
        return;
      }

      if (url.pathname === "/api/procedures") {
        const procedures = store.listByProject(options.projectId, options.repoRoot).filter((p) => p.lifecycleState !== "rejected" && p.lifecycleState !== "superseded");
        const usageCounts = countRecalls(store.listRuns(options.projectId, options.repoRoot));
        sendJson(res, 200, procedures.map((p) => ({ ...p, usageCount: usageCounts.get(p.id) ?? 0 })));
        return;
      }

      const procedureMatch = url.pathname.match(/^\/api\/procedures\/([^/]+)$/);
      if (procedureMatch?.[1] && req.method === "DELETE") {
        const procedure = store.getById(procedureMatch[1]);
        if (!procedure) {
          sendJson(res, 404, { error: "Procedure not found" });
          return;
        }
        store.setLifecycleState(procedure.id, "rejected");
        sendJson(res, 200, { ok: true });
        return;
      }

      if (procedureMatch?.[1]) {
        const procedure = store.getById(procedureMatch[1]);
        if (!procedure) {
          sendJson(res, 404, { error: "Procedure not found" });
          return;
        }
        const usageCounts = countRecalls(store.listRuns(options.projectId, options.repoRoot));
        const runs = store.listRuns(options.projectId, options.repoRoot);
        const lastUsedRun = runs
          .filter((r) => r.recalledProcedureId === procedure.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        sendJson(res, 200, {
          ...procedure,
          note: renderProcedureNote(procedure),
          usageCount: usageCounts.get(procedure.id) ?? 0,
          ...(lastUsedRun ? { lastUsedAt: lastUsedRun.createdAt } : {}),
        });
        return;
      }

      await serveStatic(res, url.pathname);
    })().catch((error: unknown) => {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      store.close();
      reject(error.code === "EADDRINUSE" ? new Error(`Port ${options.port} is already in use. Pick another with --port, or leave it out to use any free port.`) : error);
    });
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : options.port;

  return {
    url: `http://127.0.0.1:${port}`,
    close: () => {
      server.close();
      store.close();
    },
  };
}

#!/usr/bin/env node
// MCP server exposing explicit procedure recall.
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { renderProcedureNote } from "@loopmind/core";
import { ProcedureStore } from "@loopmind/procedure-store";
import { recallHybrid, sharedRetriever } from "@loopmind/retrieval";

const PROCEDURE_DB_FILE = join(".loopmind", "procedures.db");

async function main(): Promise<void> {
  const root = process.cwd();
  const store = await ProcedureStore.open(join(root, PROCEDURE_DB_FILE));

  const server = new McpServer({ name: "loopmind", version: "0.0.1" });

  server.registerTool(
    "loopmind_recall",
    {
      title: "Recall a Loopmind procedure",
      description:
        "Looks up a verified, previously synthesized procedure for a task that matches the given query, " +
        "scoped to this project. Returns no result if nothing clears the relevance threshold.",
      inputSchema: {
        query: z.string().describe("Natural-language description of the task you are about to attempt."),
        projectId: z.string().optional().describe("Defaults to the current directory; omit it."),
        repoRoot: z.string().optional().describe("Defaults to the current directory; omit it."),
      },
    },
    async ({ query, projectId, repoRoot }) => {
      const procedure = await recallHybrid(store, { query, projectId: projectId ?? root, repoRoot: repoRoot ?? root }, sharedRetriever());
      if (!procedure) {
        return { content: [{ type: "text", text: "No matching procedure found." }] };
      }

      return { content: [{ type: "text", text: renderProcedureNote(procedure) }] };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

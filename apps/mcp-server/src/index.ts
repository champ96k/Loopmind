#!/usr/bin/env node
// MCP server exposing explicit procedure recall.
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ProcedureStore } from "@loopmind/procedure-store";
import { recallProcedure } from "./recall.js";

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
        projectId: z.string().describe("Identifier for the current project, matching the one used during capture."),
        repoRoot: z.string().describe("Absolute path to the repository root."),
      },
    },
    async ({ query, projectId, repoRoot }) => {
      const procedure = recallProcedure(store, { query, projectId, repoRoot });
      if (!procedure) {
        return { content: [{ type: "text", text: "No matching procedure found." }] };
      }

      const lines = [
        `Intent: ${procedure.intent}`,
        "Steps:",
        ...procedure.steps.map((step, index) => `${index + 1}. ${step}`),
        `Verification: ${procedure.verification.command}`,
      ];
      return { content: [{ type: "text", text: lines.join("\n") }] };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

// OpenCode plugin entrypoint: wires real OpenCode 2 plugin hooks to normalization, policy, and the trace store.
import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Plugin } from "@opencode/plugin";
import { isExcluded, loadPolicy, redactSecretsDeep, type CapturePolicy } from "@loopmind/policy";
import { TraceWriter } from "@loopmind/trace-store";
import { ProcedureStore } from "@loopmind/procedure-store";
import { recallProcedure } from "@loopmind/core";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { extractFilePath, OpencodeAdapter } from "./index.js";

const POLICY_FILE = "loopmind.policy.yaml";
const TRACE_DIR = ".loopmind/traces";
const PROCEDURE_DB_FILE = ".loopmind/procedures.db";
const STATE_FILE = ".loopmind/state.json";

/** Read per event so `loopmind pause` takes effect in a session that is already running. */
async function isPaused(directory: string): Promise<boolean> {
  try {
    const state = JSON.parse(await readFile(join(directory, STATE_FILE), "utf8")) as { paused?: boolean };
    return state.paused === true;
  } catch {
    return false;
  }
}

async function recordEvent(
  adapter: OpencodeAdapter,
  writer: TraceWriter,
  policy: CapturePolicy,
  directory: string,
  raw: unknown,
): Promise<void> {
  if (await isPaused(directory)) return;

  const withDirectory =
    typeof raw === "object" && raw !== null ? { ...(raw as Record<string, unknown>), directory } : raw;
  const event = adapter.normalizeEvent(withDirectory);
  if (!event) return;

  if (event.eventType === "prompt" && !policy.capture.prompts) return;
  if (event.eventType === "tool_call" && policy.capture.toolArguments === "none") return;
  if (event.eventType === "tool_result" && policy.capture.toolOutputs === "none") return;

  const filePath = event.arguments ? extractFilePath(event.arguments) : undefined;
  if (filePath && isExcluded(relative(directory, resolve(directory, filePath)), policy)) return;

  const sanitized = {
    ...event,
    ...(event.arguments ? { arguments: redactSecretsDeep(event.arguments) } : {}),
    payload: redactSecretsDeep(event.payload),
  };
  await writer.append(sanitized);
}

/** Renders a recalled procedure as text to prepend to the user's prompt. Never alters the user's own wording. */
function renderRecalledProcedure(procedure: { intent: string; steps: string[]; verification: { command: string } }): string {
  const steps = procedure.steps.map((step, i) => `${i + 1}. ${step}`).join("\n");
  return (
    `A previously verified procedure for a similar task exists in this project's Loopmind memory:\n\n` +
    `Intent: ${procedure.intent}\n` +
    `Steps:\n${steps}\n` +
    `Verification: ${procedure.verification.command}\n\n` +
    `Use it as a starting point if relevant; verify file contents before relying on it, since it may be stale.\n\n---\n\n`
  );
}

export default Plugin.define({
  id: "loopmind",
  async setup(ctx) {
    const adapter = new OpencodeAdapter();
    const directory = ctx.location.directory;
    const policy = await loadPolicy(join(directory, POLICY_FILE));
    const tracePath = join(directory, TRACE_DIR, "current.jsonl");
    const writer = new TraceWriter({ filePath: tracePath });
    const procedureStore = await ProcedureStore.open(join(directory, PROCEDURE_DB_FILE));
    const scope = { projectId: directory, repoRoot: directory };

    const sessionEventsAbort = new AbortController();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.created", "session.deleted"],
          signal: sessionEventsAbort.signal,
        })) {
          await recordEvent(adapter, writer, policy, directory, event);
        }
      } catch (error) {
        if (!sessionEventsAbort.signal.aborted) throw error;
      }
    })();

    const registrations = await Promise.all([
      ctx.session.hook("prompt", async (input) => {
        // Sync first so a procedure promoted moments ago (even earlier in
        // this same session) is visible to recall immediately, not only
        // after the next manual `loopmind synthesize`.
        await syncTraceIntoStore(procedureStore, tracePath, scope).catch(() => {});

        // Capture the user's own words before any injection, so intent
        // extraction (and any future recall query) reflects what the user
        // actually asked, not the procedure text we're about to prepend.
        const queryText = input.prompt.text;
        await recordEvent(adapter, writer, policy, directory, {
          type: "chat.message",
          properties: { sessionID: input.sessionID, message: { ...input.prompt, text: queryText } },
        });

        const recalled = queryText ? recallProcedure(procedureStore, { query: queryText, ...scope }) : undefined;
        if (recalled) {
          input.prompt.text = `${renderRecalledProcedure(recalled)}${queryText}`;
          await recordEvent(adapter, writer, policy, directory, {
            type: "loopmind.recall",
            properties: { sessionID: input.sessionID, procedureId: recalled.id },
          });
        }
      }),
      ctx.tool.hook("execute.before", async (input) => {
        await recordEvent(adapter, writer, policy, directory, {
          type: "tool.execute.before",
          properties: { sessionID: input.sessionID, tool: input.tool, callID: input.id, input: input.input },
        });
      }),
      ctx.tool.hook("execute.after", async (input) => {
        await recordEvent(adapter, writer, policy, directory, {
          type: "tool.execute.after",
          properties: {
            sessionID: input.sessionID,
            tool: input.tool,
            callID: input.id,
            status: input.status,
            exitCode: input.status === "completed" ? input.result.metadata?.exit : undefined,
          },
        });
      }),
      // Fires once the session finishes a round of model work, after the
      // assistant turn's token usage has actually settled on the session
      // record — tool.execute.after fires too early for that, see commit
      // history for the failed attempt to read tokens there.
      ctx.session.hook("experimental.idle", async (input) => {
        const info = await ctx.session.get({ sessionID: input.sessionID }).catch(() => undefined);
        if (!info) return;
        await recordEvent(adapter, writer, policy, directory, {
          type: "session.idle",
          properties: { sessionID: input.sessionID, tokenUsage: info.tokens },
        });
      }),
    ]);

    return async () => {
      sessionEventsAbort.abort();
      for (const registration of registrations) {
        await registration.dispose();
      }
      procedureStore.close();
    };
  },
});

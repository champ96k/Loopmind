// OpenCode plugin entrypoint: wires real OpenCode 2 plugin hooks to normalization, policy, and the trace store.
import { pipefailEnabled, withPipefail } from "./pipefail.js";
import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Plugin } from "@opencode/plugin";
import { isExcluded, loadPolicy, redactSecretsDeep, type CapturePolicy } from "@loopmind/policy";
import { TraceWriter } from "@loopmind/trace-store";
import { ProcedureStore } from "@loopmind/procedure-store";
import { renderProcedureNote, type Procedure } from "@loopmind/core";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { extractFilePath, OpencodeAdapter } from "./index.js";
import { shouldCompact } from "./compaction.js";
import { chooseMemory } from "./injection.js";
import { sharedRetriever } from "@loopmind/retrieval";
import { injectionMode, MIDRUN_AFTER_CALLS, withNote } from "./midrun.js";
import { fingerprint, isOverviewPrompt, reportFrom, reportNote, saveReport } from "./overview.js";

const POLICY_FILE = "loopmind.policy.yaml";
const TRACE_DIR = ".loopmind/traces";
const PROCEDURE_DB_FILE = ".loopmind/procedures.db";
const STATE_FILE = ".loopmind/state.json";

/**
 * Loopmind is an add-on to the agent, so nothing it does may break the agent's own request. A hook that throws
 * (a full disk, a locked database, a bug) is ignored and the agent carries on as if Loopmind were not there.
 */
export function guarded<I>(handler: (input: I) => Promise<void> | void): (input: I) => Promise<void> {
  return async (input) => {
    try {
      await handler(input);
    } catch {
      // Intentionally ignored.
    }
  };
}

async function readSemantic(directory: string): Promise<boolean> {
  try {
    return (JSON.parse(await readFile(join(directory, STATE_FILE), "utf8")) as { semantic?: boolean }).semantic === true;
  } catch {
    return false;
  }
}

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

export default Plugin.define({
  id: "loopmind",
  async setup(ctx) {
    const adapter = new OpencodeAdapter();
    const directory = ctx.location.directory;
    const policy = await loadPolicy(join(directory, POLICY_FILE));
    const tracePath = join(directory, TRACE_DIR, "current.jsonl");
    const writer = new TraceWriter({ filePath: tracePath });
    // A damaged or locked database must not stop the agent: fall back to an empty in-memory store, which recalls nothing.
    const procedureStore = await ProcedureStore.open(join(directory, PROCEDURE_DB_FILE)).catch(() => ProcedureStore.open(":memory:"));
    const scope = { projectId: directory, repoRoot: directory };
    // `loopmind semantic on` opts into a resident embedding model; until it has loaded, recall uses keywords and spelling.
    if (await readSemantic(directory)) sharedRetriever({ onnx: true });

    const injectedBySession = new Map<string, Set<string>>();
    /** `LOOPMIND_INJECT=midrun`: a memory chosen at the prompt but only given to the agent if it is still exploring after a few calls. */
    const pendingBySession = new Map<string, { procedure: Procedure; calls: number }>();
    /** Sessions answering an overview question, with the code's state when it was asked. */
    const overviewBySession = new Map<string, string>();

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
        // The event stream ending or failing only stops session bookkeeping; it must never become an unhandled error.
        void error;
      }
    })();

    const registrations = await Promise.all([
      ctx.session.hook("prompt", guarded(async (input) => {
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

        const alreadyInjected = injectedBySession.get(input.sessionID) ?? new Set<string>();

        overviewBySession.delete(input.sessionID);
        const asksOverview = policy.capture.prompts && isOverviewPrompt(queryText) && !(await isPaused(directory));
        const state = asksOverview ? await fingerprint(directory) : undefined;
        if (state) {
          overviewBySession.set(input.sessionID, state);
          const note = alreadyInjected.has(state) ? undefined : await reportNote(directory, state);
          if (note) {
            injectedBySession.set(input.sessionID, alreadyInjected.add(state));
            input.prompt.text = `${note}\n\n---\n\n${queryText}`;
            await recordEvent(adapter, writer, policy, directory, {
              type: "loopmind.recall",
              properties: { sessionID: input.sessionID, procedureId: "overview" },
            });
          }
        }

        pendingBySession.delete(input.sessionID);
        const recalled = queryText && !state && !(await isPaused(directory))
          ? await chooseMemory(procedureStore, { query: queryText, sessionId: input.sessionID, directory, alreadyInjected })
          : undefined;
        if (recalled && injectionMode() === "off") {
          // Recall is switched off: nothing is added, so the run is a plain control run.
        } else if (recalled && injectionMode() === "midrun") {
          pendingBySession.set(input.sessionID, { procedure: recalled, calls: 0 });
        } else if (recalled) {
          injectedBySession.set(input.sessionID, alreadyInjected.add(recalled.id));
          input.prompt.text = `${renderProcedureNote(recalled)}\n\n---\n\n${queryText}`;
          await recordEvent(adapter, writer, policy, directory, {
            type: "loopmind.recall",
            properties: { sessionID: input.sessionID, procedureId: recalled.id },
          });
        }

        // Done when a new prompt arrives rather than when the last task ends,
        // so nothing is spent summarizing a session that is never continued.
        const messages = await ctx.session.context({ sessionID: input.sessionID }).catch(() => []);
        if (shouldCompact(messages) && !(await isPaused(directory))) {
          await ctx.session.compact({ sessionID: input.sessionID }).catch(() => {});
        }
      })),
      ctx.tool.hook("execute.before", guarded(async (input) => {
        const changed = input.tool === "shell" && pipefailEnabled() && !(await isPaused(directory)) ? withPipefail(input.input) : undefined;
        // Recorded as the agent wrote it, plus a flag saying pipefail was applied, so the classifier knows a piped
        // check's exit code covers the whole pipeline.
        await recordEvent(adapter, writer, policy, directory, {
          type: "tool.execute.before",
          properties: {
            sessionID: input.sessionID,
            tool: input.tool,
            callID: input.id,
            input: changed ? { ...(input.input as object), pipefail: true } : input.input,
          },
        });
        if (changed) input.input = { ...(input.input as object), ...changed };
      })),
      ctx.tool.hook("execute.after", guarded(async (input) => {
        const pending = pendingBySession.get(input.sessionID);
        if (pending) {
          pending.calls++;
          const edits = ["edit", "write", "patch"].includes(input.tool);
          if (edits) {
            // Already editing, so it found the place: the note would cost without saving a search.
            pendingBySession.delete(input.sessionID);
          } else if (pending.calls >= MIDRUN_AFTER_CALLS && input.status === "completed" && !(await isPaused(directory))) {
            pendingBySession.delete(input.sessionID);
            input.result = withNote(input.result, renderProcedureNote(pending.procedure));
            injectedBySession.set(input.sessionID, (injectedBySession.get(input.sessionID) ?? new Set()).add(pending.procedure.id));
            await recordEvent(adapter, writer, policy, directory, {
              type: "loopmind.recall",
              properties: { sessionID: input.sessionID, procedureId: pending.procedure.id },
            });
          }
        }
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
      })),
      // Fires once the session finishes a round of model work, after the
      // assistant turn's token usage has actually settled on the session
      // record — tool.execute.after fires too early for that, see commit
      // history for the failed attempt to read tokens there.
      ctx.session.hook("experimental.idle", guarded(async (input) => {
        const info = await ctx.session.get({ sessionID: input.sessionID }).catch(() => undefined);
        if (!info) return;
        await recordEvent(adapter, writer, policy, directory, {
          type: "session.idle",
          properties: { sessionID: input.sessionID, tokenUsage: info.tokens },
        });

        const state = overviewBySession.get(input.sessionID);
        // A report is only kept if the code did not change while it was written.
        if (!state || (await isPaused(directory)) || (await fingerprint(directory)) !== state) return;
        const report = reportFrom(await ctx.session.context({ sessionID: input.sessionID }).catch(() => []));
        if (report) await saveReport(directory, state, report);
      })),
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

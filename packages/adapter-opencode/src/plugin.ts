// OpenCode plugin entrypoint: wires real OpenCode 2 plugin hooks to normalization, policy, and the trace store.
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";
import { isExcluded, loadPolicy, redactSecretsDeep, type CapturePolicy } from "@loopmind/policy";
import { TraceWriter } from "@loopmind/trace-store";
import { OpencodeAdapter } from "./index.js";

const POLICY_FILE = "loopmind.policy.yaml";
const TRACE_DIR = ".loopmind/traces";

async function recordEvent(
  adapter: OpencodeAdapter,
  writer: TraceWriter,
  policy: CapturePolicy,
  directory: string,
  raw: unknown,
): Promise<void> {
  const withDirectory =
    typeof raw === "object" && raw !== null ? { ...(raw as Record<string, unknown>), directory } : raw;
  const event = adapter.normalizeEvent(withDirectory);
  if (!event) return;

  if (event.eventType === "prompt" && !policy.capture.prompts) return;
  if (event.eventType === "tool_call" && policy.capture.toolArguments === "none") return;
  if (event.eventType === "tool_result" && policy.capture.toolOutputs === "none") return;

  const filePath = typeof event.payload.file === "string" ? (event.payload.file as string) : undefined;
  if (filePath && isExcluded(filePath, policy)) return;

  const sanitized = { ...event, payload: redactSecretsDeep(event.payload) };
  await writer.append(sanitized);
}

export default Plugin.define({
  id: "loopmind",
  async setup(ctx) {
    const adapter = new OpencodeAdapter();
    const directory = ctx.location.directory;
    const policy = await loadPolicy(join(directory, POLICY_FILE));
    const writer = new TraceWriter({ filePath: join(directory, TRACE_DIR, "current.jsonl") });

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
        await recordEvent(adapter, writer, policy, directory, {
          type: "chat.message",
          properties: { sessionID: input.sessionID, message: input.prompt },
        });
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
    };
  },
});

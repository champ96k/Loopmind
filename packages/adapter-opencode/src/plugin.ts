// OpenCode plugin entrypoint: wires real Hooks to normalization, policy, and the trace store.
import { join } from "node:path";
import type { Hooks, Plugin } from "@opencode-ai/plugin";
import { isExcluded, loadPolicy, redactSecretsDeep, type CapturePolicy } from "@loopmind/policy";
import { TraceWriter } from "@loopmind/trace-store";
import { OpencodeAdapter } from "./index.js";

const POLICY_FILE = "loopmind.policy.yaml";
const TRACE_DIR = ".loopmind/traces";

async function recordEvent(
  adapter: OpencodeAdapter,
  writer: TraceWriter,
  policy: CapturePolicy,
  raw: unknown,
): Promise<void> {
  const event = adapter.normalizeEvent(raw);
  if (!event) return;

  if (event.eventType === "prompt" && !policy.capture.prompts) return;
  if (event.eventType === "tool_call" && policy.capture.toolArguments === "none") return;
  if (event.eventType === "tool_result" && policy.capture.toolOutputs === "none") return;

  const filePath = typeof event.payload.file === "string" ? (event.payload.file as string) : undefined;
  if (filePath && isExcluded(filePath, policy)) return;

  const sanitized = { ...event, payload: redactSecretsDeep(event.payload) };
  await writer.append(sanitized);
}

export const LoopmindPlugin: Plugin = async (input) => {
  const adapter = new OpencodeAdapter();
  const policy = await loadPolicy(join(input.directory, POLICY_FILE));
  const writer = new TraceWriter({ filePath: join(input.directory, TRACE_DIR, "current.jsonl") });

  const hooks: Hooks = {
    event: async ({ event }) => {
      await recordEvent(adapter, writer, policy, event);
    },
    "chat.message": async (hookInput, output) => {
      await recordEvent(adapter, writer, policy, {
        type: "chat.message",
        properties: { sessionID: hookInput.sessionID, message: output.message },
      });
    },
    "tool.execute.before": async (hookInput) => {
      await recordEvent(adapter, writer, policy, {
        type: "tool.execute.before",
        properties: { sessionID: hookInput.sessionID, tool: hookInput.tool, callID: hookInput.callID },
      });
    },
    "tool.execute.after": async (hookInput, output) => {
      await recordEvent(adapter, writer, policy, {
        type: "tool.execute.after",
        properties: {
          sessionID: hookInput.sessionID,
          tool: hookInput.tool,
          callID: hookInput.callID,
          title: output.title,
        },
      });
    },
  };

  return hooks;
};

export default LoopmindPlugin;

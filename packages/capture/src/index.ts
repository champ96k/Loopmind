// What every agent adapter shares: where Loopmind keeps its files, pause state, policy-filtered recording,
// and the rule that nothing here may break the agent.
import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { AgentAdapter } from "@loopmind/adapter-sdk";
import { isExcluded, redactSecretsDeep, type CapturePolicy } from "@loopmind/policy";
import type { TraceWriter } from "@loopmind/trace-store";

export const POLICY_FILE = "loopmind.policy.yaml";
export const TRACE_DIR = ".loopmind/traces";
export const PROCEDURE_DB_FILE = ".loopmind/procedures.db";
export const STATE_FILE = ".loopmind/state.json";

interface ProjectState {
  paused?: boolean;
  semantic?: boolean;
}

async function readState(directory: string): Promise<ProjectState> {
  try {
    return JSON.parse(await readFile(join(directory, STATE_FILE), "utf8")) as ProjectState;
  } catch {
    return {};
  }
}

/** Read per event so `loopmind pause` takes effect in a session that is already running. */
export async function isPaused(directory: string): Promise<boolean> {
  return (await readState(directory)).paused === true;
}

export async function readSemantic(directory: string): Promise<boolean> {
  return (await readState(directory)).semantic === true;
}

/**
 * Loopmind is an add-on to the agent, so nothing it does may break the agent's own request. A handler that throws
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

const FILE_PATH_KEYS = ["path", "filePath", "file", "file_path"];

export function filePathOf(toolInput: Record<string, unknown>): string | undefined {
  for (const key of FILE_PATH_KEYS) {
    const value = toolInput[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

/**
 * Normalizes a raw agent event, applies the capture policy (what may be recorded, which files are excluded, secret
 * redaction) and appends it to the trace. Does nothing while paused.
 */
export async function recordEvent(
  adapter: Pick<AgentAdapter, "normalizeEvent">,
  writer: TraceWriter,
  policy: CapturePolicy,
  directory: string,
  raw: unknown,
): Promise<void> {
  if (await isPaused(directory)) return;

  const withDirectory = typeof raw === "object" && raw !== null ? { ...(raw as Record<string, unknown>), directory } : raw;
  const event = adapter.normalizeEvent(withDirectory);
  if (!event) return;

  if (event.eventType === "prompt" && !policy.capture.prompts) return;
  if (event.eventType === "tool_call" && policy.capture.toolArguments === "none") return;
  if (event.eventType === "tool_result" && policy.capture.toolOutputs === "none") return;

  const filePath = event.arguments ? filePathOf(event.arguments) : undefined;
  if (filePath && isExcluded(relative(directory, resolve(directory, filePath)), policy)) return;

  await writer.append({
    ...event,
    ...(event.arguments ? { arguments: redactSecretsDeep(event.arguments) } : {}),
    payload: redactSecretsDeep(event.payload),
  });
}

/**
 * `midrun` (default): the note is appended to the output of the third tool call, and only if no edit has
 *   happened yet, so a task that finds its place quickly never pays for it. In 40 controlled pairs it
 *   used less context than no memory in 18, and less than `prompt` on both task shapes.
 * `prompt`: the note is prepended to the user's prompt, so every matched task pays for it.
 * `off`: recall never injects (used for control runs).
 */
export function injectionMode(env: NodeJS.ProcessEnv = process.env): "prompt" | "midrun" | "off" {
  const mode = env.LOOPMIND_INJECT;
  return mode === "prompt" || mode === "off" ? mode : "midrun";
}

/** The Nth call after which a still-exploring agent gets the note. */
export const MIDRUN_AFTER_CALLS = 3;


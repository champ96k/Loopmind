// Handles one hook call from an agent that runs a command per event: records it, and may hand the agent a memory.
// What differs between agents (event names, field names, how context is returned) lives in a small `HookDialect`.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentAdapter } from "@loopmind/adapter-sdk";
import { guarded, injectionMode, isPaused, MIDRUN_AFTER_CALLS, POLICY_FILE, PROCEDURE_DB_FILE, recordEvent, TRACE_DIR } from "@loopmind/capture";
import { renderProcedureNote } from "@loopmind/core";
import type { TokenUsage } from "@loopmind/event-protocol";
import { loadPolicy } from "@loopmind/policy";
import { ProcedureStore } from "@loopmind/procedure-store";
import { chooseMemory, Retriever } from "@loopmind/retrieval";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { TraceWriter } from "@loopmind/trace-store";

const MAX_SESSIONS = 20;

/** The events every dialect maps its own names onto. */
export type CanonicalEvent =
  | "SessionStart" | "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "PostToolUseFailure" | "Stop" | "SessionEnd" | "ModelUsage";

export interface HookDialect {
  /** Name used in the session state file and the hook command. */
  agent: string;
  /** A fresh adapter, whose `normalizeEvent` reads this agent's payloads with `hook_event_name` set to the canonical name. */
  adapter(): AgentAdapter;
  /** The canonical event for the agent's own event name, or undefined to ignore it. */
  canonicalEvent(name: string): CanonicalEvent | undefined;
  sessionId(payload: Record<string, unknown>): string;
  directory(payload: Record<string, unknown>, env: NodeJS.ProcessEnv): string;
  prompt(payload: Record<string, unknown>): string;
  toolName(payload: Record<string, unknown>): string;
  /** True for a tool that changes files. Once the agent does that it has found its place and needs no note. */
  isEditTool(tool: string): boolean;
  /** Cumulative session usage at a `Stop`, from a transcript. Agents that report usage per request use `usageDelta`. */
  transcriptUsage?(payload: Record<string, unknown>): Promise<TokenUsage | undefined>;
  /** Usage reported by one event (a model request), to be added to the session total. */
  usageDelta?(payload: Record<string, unknown>): TokenUsage | undefined;
  /** What the agent expects on stdout to carry `text` as extra context for this event; undefined when it cannot take context there. */
  contextOutput(event: CanonicalEvent, text: string): string | undefined;
  /** Output some events must always print (an agent that treats empty output as a failure). */
  defaultOutput?(event: CanonicalEvent): string;
  /** Record a tool call and its result together at the result, for agents whose pre-tool hook is a permission gate. */
  recordsCallAtResult?: boolean;
}

interface SessionState {
  /** A memory chosen at the prompt, held back until the agent has made a few calls without editing. */
  pending?: { procedureId: string; calls: number };
  injected: string[];
  usage?: TokenUsage;
}
type StateFile = Record<string, SessionState>;

const sessionFile = (dialect: HookDialect) => `.loopmind/${dialect.agent}-session.json`;

async function readSessions(directory: string, dialect: HookDialect): Promise<StateFile> {
  try {
    return JSON.parse(await readFile(join(directory, sessionFile(dialect)), "utf8")) as StateFile;
  } catch {
    return {};
  }
}

async function writeSessions(directory: string, dialect: HookDialect, sessions: StateFile): Promise<void> {
  const keep = Object.fromEntries(Object.entries(sessions).slice(-MAX_SESSIONS));
  await mkdir(join(directory, ".loopmind"), { recursive: true });
  await writeFile(join(directory, sessionFile(dialect)), JSON.stringify(keep));
}

const add = (a: TokenUsage | undefined, b: TokenUsage): TokenUsage => ({
  input: (a?.input ?? 0) + b.input,
  output: (a?.output ?? 0) + b.output,
  reasoning: (a?.reasoning ?? 0) + b.reasoning,
  cacheRead: (a?.cacheRead ?? 0) + b.cacheRead,
  cacheWrite: (a?.cacheWrite ?? 0) + b.cacheWrite,
});

/**
 * Runs the hook for the agent's own event name and the JSON it sent on stdin. Returns what to print on stdout:
 * empty unless a memory is being handed to the agent (or the agent needs a fixed reply). Never throws: a failure
 * here must not reach the agent.
 */
export async function runAgentHook(dialect: HookDialect, eventName: string, stdin: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const event = dialect.canonicalEvent(eventName);
  let output = event ? (dialect.defaultOutput?.(event) ?? "") : "";
  if (!event) return output;

  await guarded(async () => {
    const payload = JSON.parse(stdin) as Record<string, unknown>;
    const sessionId = dialect.sessionId(payload);
    const directory = dialect.directory(payload, env);
    const adapter = dialect.adapter();
    const policy = await loadPolicy(join(directory, POLICY_FILE));
    const writer = new TraceWriter({ filePath: join(directory, TRACE_DIR, "current.jsonl") });
    const record = (name: string, extra: Record<string, unknown> = {}) =>
      recordEvent(adapter, writer, policy, directory, { ...payload, hook_event_name: name, ...extra });

    if (event === "ModelUsage") {
      const delta = dialect.usageDelta?.(payload);
      if (delta) {
        const sessions = await readSessions(directory, dialect);
        const session = (sessions[sessionId] ??= { injected: [] });
        session.usage = add(session.usage, delta);
        await writeSessions(directory, dialect, sessions);
      }
      return;
    }

    if (event === "Stop") {
      const fromTranscript = await dialect.transcriptUsage?.(payload);
      const usage = fromTranscript ?? (await readSessions(directory, dialect))[sessionId]?.usage;
      await record("Stop", usage ? { tokenUsage: usage } : {});
      return;
    }

    if (event === "UserPromptSubmit") {
      await record("UserPromptSubmit");
      output = (await onPrompt(dialect, directory, sessionId, dialect.prompt(payload), writer, env)) || output;
      return;
    }

    if ((event === "PostToolUse" || event === "PostToolUseFailure") && dialect.recordsCallAtResult) await record("PreToolUse");
    await record(event);
    if (event === "PostToolUse" || event === "PostToolUseFailure") {
      output = (await onToolResult(dialect, directory, sessionId, dialect.toolName(payload), event, record)) || output;
    }
  })(undefined);
  return output;
}

async function onPrompt(dialect: HookDialect, directory: string, sessionId: string, prompt: string, writer: TraceWriter, env: NodeJS.ProcessEnv): Promise<string> {
  // An agent that cannot take context at the prompt still gets the note, a few calls in.
  const requested = injectionMode(env);
  const mode = requested === "prompt" && dialect.contextOutput("UserPromptSubmit", "") === undefined ? "midrun" : requested;
  const sessions = await readSessions(directory, dialect);
  const session = (sessions[sessionId] ??= { injected: [] });
  delete session.pending;

  if (mode === "off" || (await isPaused(directory)) || prompt.trim() === "") {
    await writeSessions(directory, dialect, sessions);
    return "";
  }

  const store = await ProcedureStore.open(join(directory, PROCEDURE_DB_FILE));
  const retriever = new Retriever();
  try {
    // Sync first so a memory made moments ago, even earlier in this session, is visible to recall now.
    await syncTraceIntoStore(store, join(directory, TRACE_DIR, "current.jsonl"), { projectId: directory, repoRoot: directory }).catch(() => {});
    const procedure = await chooseMemory(store, { query: prompt, sessionId, directory, alreadyInjected: new Set(session.injected), retriever });
    if (!procedure) {
      await writeSessions(directory, dialect, sessions);
      return "";
    }
    if (mode === "midrun") {
      session.pending = { procedureId: procedure.id, calls: 0 };
      await writeSessions(directory, dialect, sessions);
      return "";
    }
    session.injected.push(procedure.id);
    await writeSessions(directory, dialect, sessions);
    await recordEvent(dialect.adapter(), writer, await loadPolicy(join(directory, POLICY_FILE)), directory, {
      hook_event_name: "loopmind.recall", session_id: sessionId, conversation_id: sessionId, directory, procedureId: procedure.id,
    });
    return dialect.contextOutput("UserPromptSubmit", renderProcedureNote(procedure)) ?? "";
  } finally {
    retriever.close();
    store.close();
  }
}

async function onToolResult(
  dialect: HookDialect,
  directory: string,
  sessionId: string,
  tool: string,
  event: CanonicalEvent,
  record: (name: string, extra?: Record<string, unknown>) => Promise<void>,
): Promise<string> {
  const sessions = await readSessions(directory, dialect);
  const session = sessions[sessionId];
  const pending = session?.pending;
  if (!session || !pending) return "";

  if (dialect.isEditTool(tool)) {
    // Already editing, so it found the place: the note would cost without saving a search.
    delete session.pending;
    await writeSessions(directory, dialect, sessions);
    return "";
  }
  pending.calls++;
  if (pending.calls < MIDRUN_AFTER_CALLS || event !== "PostToolUse" || (await isPaused(directory))) {
    await writeSessions(directory, dialect, sessions);
    return "";
  }

  delete session.pending;
  const store = await ProcedureStore.open(join(directory, PROCEDURE_DB_FILE));
  try {
    const procedure = store.getById(pending.procedureId);
    const text = procedure ? renderProcedureNote(procedure) : undefined;
    const out = text === undefined ? undefined : dialect.contextOutput("PostToolUse", text);
    if (!procedure || out === undefined) {
      await writeSessions(directory, dialect, sessions);
      return "";
    }
    session.injected.push(procedure.id);
    await writeSessions(directory, dialect, sessions);
    await record("loopmind.recall", { procedureId: procedure.id, tool_name: undefined });
    return out;
  } finally {
    store.close();
  }
}

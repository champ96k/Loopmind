// Handles one Claude Code hook call: records the event, and (on a prompt or a tool result) may hand the agent a memory.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { guarded, injectionMode, isPaused, MIDRUN_AFTER_CALLS, POLICY_FILE, PROCEDURE_DB_FILE, recordEvent, TRACE_DIR } from "@loopmind/capture";
import { renderProcedureNote } from "@loopmind/core";
import { loadPolicy } from "@loopmind/policy";
import { ProcedureStore } from "@loopmind/procedure-store";
import { chooseMemory, Retriever } from "@loopmind/retrieval";
import { syncTraceIntoStore } from "@loopmind/synthesis";
import { TraceWriter } from "@loopmind/trace-store";
import { ClaudeCodeAdapter } from "./index.js";
import { sessionUsage } from "./transcript.js";

const SESSION_FILE = ".loopmind/claude-session.json";
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const MAX_SESSIONS = 20;

interface SessionState {
  /** A memory chosen at the prompt, held back until the agent has made a few calls without editing. */
  pending?: { procedureId: string; calls: number };
  injected: string[];
}
type StateFile = Record<string, SessionState>;

async function readSessions(directory: string): Promise<StateFile> {
  try {
    return JSON.parse(await readFile(join(directory, SESSION_FILE), "utf8")) as StateFile;
  } catch {
    return {};
  }
}

async function writeSessions(directory: string, sessions: StateFile): Promise<void> {
  const keep = Object.fromEntries(Object.entries(sessions).slice(-MAX_SESSIONS));
  await mkdir(join(directory, ".loopmind"), { recursive: true });
  await writeFile(join(directory, SESSION_FILE), JSON.stringify(keep));
}

const context = (hookEventName: string, additionalContext: string) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } });

/**
 * Runs the hook named `event` for the JSON Claude Code sent on stdin. Returns what to print on stdout, which is
 * empty unless a memory is being handed to the agent. Never throws: a failure here must not reach the agent.
 */
export async function runHook(event: string, stdin: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  let output = "";
  await guarded(async () => {
    const payload = JSON.parse(stdin) as Record<string, unknown>;
    const sessionId = typeof payload.session_id === "string" ? payload.session_id : "";
    const directory = env.CLAUDE_PROJECT_DIR ?? (typeof payload.cwd === "string" ? payload.cwd : process.cwd());
    const adapter = new ClaudeCodeAdapter();
    const policy = await loadPolicy(join(directory, POLICY_FILE));
    const writer = new TraceWriter({ filePath: join(directory, TRACE_DIR, "current.jsonl") });
    const record = (extra: Record<string, unknown>) => recordEvent(adapter, writer, policy, directory, { ...payload, hook_event_name: event, ...extra });

    if (event === "Stop") {
      const usage = typeof payload.transcript_path === "string" ? await sessionUsage(payload.transcript_path) : undefined;
      await record(usage ? { tokenUsage: usage } : {});
      return;
    }

    if (event === "UserPromptSubmit") {
      await record({});
      output = await onPrompt(directory, sessionId, typeof payload.prompt === "string" ? payload.prompt : "", writer, env);
      return;
    }

    await record({});
    if (event === "PostToolUse" || event === "PostToolUseFailure") {
      output = await onToolResult(directory, sessionId, typeof payload.tool_name === "string" ? payload.tool_name : "", event, (extra) => record(extra));
    }
  })(undefined);
  return output;
}

async function onPrompt(directory: string, sessionId: string, prompt: string, writer: TraceWriter, env: NodeJS.ProcessEnv): Promise<string> {
  const mode = injectionMode(env);
  const sessions = await readSessions(directory);
  const session = sessions[sessionId] ?? { injected: [] };
  delete session.pending;
  sessions[sessionId] = session;

  if (mode === "off" || (await isPaused(directory)) || prompt.trim() === "") {
    await writeSessions(directory, sessions);
    return "";
  }

  const store = await ProcedureStore.open(join(directory, PROCEDURE_DB_FILE));
  const retriever = new Retriever();
  try {
    // Sync first so a memory made moments ago, even earlier in this session, is visible to recall now.
    await syncTraceIntoStore(store, join(directory, TRACE_DIR, "current.jsonl"), { projectId: directory, repoRoot: directory }).catch(() => {});
    const procedure = await chooseMemory(store, { query: prompt, sessionId, directory, alreadyInjected: new Set(session.injected), retriever });
    if (!procedure) {
      await writeSessions(directory, sessions);
      return "";
    }
    if (mode === "midrun") {
      session.pending = { procedureId: procedure.id, calls: 0 };
      await writeSessions(directory, sessions);
      return "";
    }
    session.injected.push(procedure.id);
    await writeSessions(directory, sessions);
    await recordEvent(new ClaudeCodeAdapter(), writer, await loadPolicy(join(directory, POLICY_FILE)), directory, {
      hook_event_name: "loopmind.recall",
      session_id: sessionId,
      procedureId: procedure.id,
    });
    return context("UserPromptSubmit", renderProcedureNote(procedure));
  } finally {
    retriever.close();
    store.close();
  }
}

async function onToolResult(
  directory: string,
  sessionId: string,
  tool: string,
  event: string,
  record: (extra: Record<string, unknown>) => Promise<void>,
): Promise<string> {
  const sessions = await readSessions(directory);
  const session = sessions[sessionId];
  const pending = session?.pending;
  if (!session || !pending) return "";

  if (EDIT_TOOLS.has(tool)) {
    // Already editing, so it found the place: the note would cost without saving a search.
    delete session.pending;
    await writeSessions(directory, sessions);
    return "";
  }
  pending.calls++;
  if (pending.calls < MIDRUN_AFTER_CALLS || event !== "PostToolUse" || (await isPaused(directory))) {
    await writeSessions(directory, sessions);
    return "";
  }

  delete session.pending;
  const store = await ProcedureStore.open(join(directory, PROCEDURE_DB_FILE));
  try {
    const procedure = store.getById(pending.procedureId);
    if (!procedure) {
      await writeSessions(directory, sessions);
      return "";
    }
    session.injected.push(procedure.id);
    await writeSessions(directory, sessions);
    await record({ hook_event_name: "loopmind.recall", procedureId: procedure.id, tool_name: undefined });
    return context("PostToolUse", renderProcedureNote(procedure));
  } finally {
    store.close();
  }
}

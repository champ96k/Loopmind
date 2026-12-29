// Saves the agent's answer to a "what is the state of this project" question
// and reuses it while the code is unchanged, so the project is not explored again.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { redactSecrets } from "@loopmind/policy";

const REPORT_FILE = ".loopmind/overview.json";

// A prompt counts only if every word is one of these, so a question about
// anything specific ("check the login progress bar") is never answered from
// an old report.
const SUBJECT_WORDS = "progress status overview analysis analyze analyse summary summarize summarise review project repo repository codebase";
const FILLER_WORDS =
  "a about again all and any can check code current deeply do explain first for full give how is it me my now of our please report show tell the this to understand we what whole you";
const SUBJECTS = new Set(SUBJECT_WORDS.split(" "));
const ALLOWED = new Set([...SUBJECTS, ...FILLER_WORDS.split(" ")]);

// Below this the answer was cheap to produce, or came from the conversation.
const MIN_TOOL_CALLS = 3;
const MIN_REPORT_CHARS = 300;
// About 1,500 tokens, far less than exploring the project again.
const MAX_REPORT_CHARS = 6000;

export function isOverviewPrompt(prompt: string): boolean {
  const words = prompt.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.some((word) => SUBJECTS.has(word)) && words.every((word) => ALLOWED.has(word));
}

/**
 * Identifies the current state of the code: the commit plus every changed or
 * untracked file. Ignored files are not covered. Undefined outside git.
 */
export async function fingerprint(directory: string): Promise<string | undefined> {
  const git = async (...args: string[]) => (await promisify(execFile)("git", ["-C", directory, ...args])).stdout;
  try {
    const root = (await git("rev-parse", "--show-toplevel")).trim();
    const head = await git("rev-parse", "HEAD");
    const status = await git("status", "--porcelain", "-z", "-uall", "--", ".", ":(exclude).loopmind");
    const hash = createHash("sha256").update(head).update(status);
    for (const entry of status.split("\0").filter(Boolean)) {
      const file = await stat(join(root, entry.slice(3))).catch(() => undefined);
      hash.update(file ? `${file.size}:${file.mtimeMs}` : "-");
    }
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}

interface Message {
  type: string;
  content?: ReadonlyArray<{ type: string; text?: string }>;
}

/** The agent's final answer to the latest prompt, if it took real exploration to produce. */
export function reportFrom(messages: readonly Message[]): string | undefined {
  const turn = messages.slice(messages.map((m) => m.type).lastIndexOf("user") + 1);
  const assistant = turn.filter((m) => m.type === "assistant");
  const toolCalls = assistant.flatMap((m) => m.content ?? []).filter((part) => part.type === "tool").length;
  const text = (assistant.at(-1)?.content ?? [])
    .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
    .join("\n")
    .trim();
  return toolCalls >= MIN_TOOL_CALLS && text.length >= MIN_REPORT_CHARS ? text : undefined;
}

export async function saveReport(directory: string, state: string, report: string): Promise<void> {
  const path = join(directory, REPORT_FILE);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ fingerprint: state, report: redactSecrets(report) }));
}

/** The saved report as a note for the agent, or undefined if the code has changed since. */
export async function reportNote(directory: string, state: string): Promise<string | undefined> {
  let saved: { fingerprint?: string; report?: string };
  try {
    saved = JSON.parse(await readFile(join(directory, REPORT_FILE), "utf8")) as typeof saved;
  } catch {
    return undefined;
  }
  if (saved.fingerprint !== state || !saved.report) return undefined;

  let report = saved.report;
  if (report.length > MAX_REPORT_CHARS) {
    report = `${report.slice(0, report.lastIndexOf("\n", MAX_REPORT_CHARS))}\n(report shortened)`;
  }
  return `Loopmind saved this report from an earlier session. The code has not changed since. Answer from it, and use tools only for what it does not cover.\n\n${report}`;
}

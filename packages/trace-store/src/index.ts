// Append-only JSONL trace recorder and reader.
import { mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AgentEvent } from "@loopmind/event-protocol";

export interface TraceWriterOptions {
  /** Absolute path to the JSONL trace file. */
  filePath: string;
  /** Reject events whose serialized payload exceeds this many bytes. Default 64 KiB. */
  maxEventBytes?: number;
}

/**
 * Appends normalized events to a local JSONL file. Each write is a single
 * O_APPEND write of one line, which is atomic for writes under PIPE_BUF on
 * POSIX systems, so concurrent appends from the same process cannot
 * interleave partial lines.
 */
export class TraceWriter {
  private readonly filePath: string;
  private readonly maxEventBytes: number;
  private readonly seenEventIds = new Set<string>();

  constructor(options: TraceWriterOptions) {
    this.filePath = options.filePath;
    this.maxEventBytes = options.maxEventBytes ?? 64 * 1024;
  }

  /** Appends an event. Returns false if the event was skipped (duplicate or oversized). */
  async append(event: AgentEvent): Promise<boolean> {
    if (this.seenEventIds.has(event.eventId)) {
      return false;
    }

    const line = JSON.stringify(event) + "\n";
    if (Buffer.byteLength(line, "utf8") > this.maxEventBytes) {
      return false;
    }

    await mkdir(dirname(this.filePath), { recursive: true });
    const handle = await open(this.filePath, "a");
    try {
      await handle.appendFile(line, "utf8");
    } finally {
      await handle.close();
    }

    this.seenEventIds.add(event.eventId);
    return true;
  }
}

export interface ReadTraceResult {
  events: AgentEvent[];
  /** Number of lines that failed to parse and were skipped (e.g. partial writes). */
  skippedLines: number;
}

/** Reads and parses a JSONL trace file, safely skipping malformed/partial lines. */
export async function readTrace(filePath: string): Promise<ReadTraceResult> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { events: [], skippedLines: 0 };
    }
    throw error;
  }

  const events: AgentEvent[] = [];
  let skippedLines = 0;
  const seenEventIds = new Set<string>();

  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as AgentEvent;
      if (!isAgentEvent(parsed)) {
        skippedLines++;
        continue;
      }
      if (seenEventIds.has(parsed.eventId)) {
        continue;
      }
      seenEventIds.add(parsed.eventId);
      events.push(parsed);
    } catch {
      skippedLines++;
    }
  }

  return { events, skippedLines };
}

function isAgentEvent(value: unknown): value is AgentEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.eventId === "string" &&
    typeof v.sessionId === "string" &&
    typeof v.eventType === "string" &&
    typeof v.timestamp === "string"
  );
}

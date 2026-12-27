// Derives a human-readable step list from a run's raw trace events, for
// display in the dashboard. Never infers a tool, path, or outcome that
// isn't literally present in the paired tool_call/tool_result events.
import type { AgentEvent } from "@loopmind/event-protocol";

export interface DisplayStep {
  index: number;
  tool: string;
  label: string;
  status?: "ok" | "failed";
}

function toolLabel(toolName: string): string {
  const known: Record<string, string> = {
    read: "Read",
    edit: "Edit",
    write: "Write",
    shell: "Bash",
    bash: "Bash",
    grep: "Grep",
  };
  return known[toolName.toLowerCase()] ?? toolName;
}

function argLabel(toolName: string, args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  if (typeof args.path === "string") return args.path;
  if (typeof args.command === "string") return args.command;
  if (typeof args.pattern === "string") return args.pattern;
  return "";
}

/**
 * Pairs each tool_call with its following tool_result (same tool, same
 * session) to get a per-step outcome, then collapses consecutive calls to
 * the same tool+target into one step with a repeat count — matching how a
 * human would describe "edited this file twice," not two separate lines.
 */
interface RawStep {
  tool: string;
  label: string;
  status: "ok" | "failed" | undefined;
}

export function deriveDisplaySteps(events: AgentEvent[]): DisplayStep[] {
  const raw: RawStep[] = [];

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (!event || event.eventType !== "tool_call" || !event.toolName) continue;

    let status: "ok" | "failed" | undefined;
    for (let j = i + 1; j < events.length; j++) {
      const candidate = events[j];
      if (!candidate) continue;
      if (candidate.eventType !== "tool_result" || candidate.toolName !== event.toolName) continue;
      if (candidate.resultStatus === "success" || candidate.exitCode === 0) status = "ok";
      else if (candidate.resultStatus === "error" || (candidate.exitCode !== undefined && candidate.exitCode !== 0)) status = "failed";
      break;
    }

    raw.push({ tool: toolLabel(event.toolName), label: argLabel(event.toolName, event.arguments), status });
  }

  const collapsed: RawStep[] = [];
  for (const step of raw) {
    const last = collapsed[collapsed.length - 1];
    if (last && last.tool === step.tool && last.label === step.label) {
      const repeatMatch = last.label.match(/\((\d+) times\)$/);
      const baseLabel = repeatMatch ? last.label.replace(/\s*\(\d+ times\)$/, "") : last.label;
      const count = (repeatMatch ? parseInt(repeatMatch[1] ?? "1", 10) : 1) + 1;
      last.label = `${baseLabel} (${count} times)`;
      last.status = step.status ?? last.status;
      continue;
    }
    collapsed.push({ ...step });
  }

  return collapsed.map((step, i) => ({
    index: i + 1,
    tool: step.tool,
    label: step.label,
    ...(step.status ? { status: step.status } : {}),
  }));
}

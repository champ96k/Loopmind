// Entry point an agent runs for each hook: `node hook.js <agent> <EventName>` with the event's JSON on stdin.
// Kept separate from the main CLI so it starts quickly, and it always exits 0 so it can never block the agent.
import { claudeDialect } from "@loopmind/adapter-claude-code";
import { codexDialect } from "@loopmind/adapter-codex";
import { cursorDialect } from "@loopmind/adapter-cursor";
import { runAgentHook, type HookDialect } from "@loopmind/agent-hooks";

const DIALECTS: Record<string, HookDialect> = { claude: claudeDialect, codex: codexDialect, cursor: cursorDialect };

const dialect = DIALECTS[process.argv[2] ?? ""];
const event = process.argv[3] ?? "";
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const output = dialect ? await runAgentHook(dialect, event, Buffer.concat(chunks).toString("utf8")).catch(() => "") : "";
if (output) process.stdout.write(output);

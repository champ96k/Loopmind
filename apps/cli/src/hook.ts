// Entry point Claude Code runs for each hook: `node hook.js <EventName>` with the event's JSON on stdin.
// Kept separate from the main CLI so it starts quickly, and it always exits 0 so it can never block the agent.
import { runHook } from "@loopmind/adapter-claude-code";

const event = process.argv[2] ?? "";
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const output = await runHook(event, Buffer.concat(chunks).toString("utf8")).catch(() => "");
if (output) process.stdout.write(output);

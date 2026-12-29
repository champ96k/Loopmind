// node tests/retrieval/run.ts [vectorMinSemantic] : accuracy of lexical vs hybrid retrieval on labeled cases.
import { hashIntent, recallProcedure, type Procedure } from "../../packages/core/dist/index.js";
import { HashingEmbedder, loadOnnxEmbedder, Retriever, type Embedder } from "../../packages/retrieval/dist/index.js";
import { MEMORIES, QUERIES } from "./dataset.ts";

const now = new Date().toISOString();
const procedures: Procedure[] = MEMORIES.map((m) => ({
  id: m.id, intent: m.intent, intentHash: hashIntent(m.intent), scope: { projectId: "p", repoRoot: "/r" }, parameters: [], steps: [],
  filesTouched: m.files, dependenciesTouched: [], verification: { command: "npm test", exitCode: 0, relevanceChecked: true },
  preconditions: [], sourceTraceRefs: [], trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
  lifecycleState: "verified", version: 1, createdAt: now, updatedAt: now,
}));

type Finder = (query: string) => Promise<string | undefined>;

async function score(label: string, find: Finder): Promise<void> {
  const tally = { same: [0, 0], paraphrase: [0, 0], different: [0, 0] } as Record<string, [number, number]>;
  let ms = 0;
  for (const q of QUERIES) {
    const t = performance.now();
    const got = await find(q.query);
    ms += performance.now() - t;
    tally[q.kind]![1]++;
    if (q.kind === "different" ? got === undefined : got === q.expect) tally[q.kind]![0]++;
  }
  const pct = (k: string) => `${tally[k]![0]}/${tally[k]![1]}`;
  console.log(`${label.padEnd(22)} same ${pct("same")}  paraphrase ${pct("paraphrase")}  correctly-silent ${pct("different")}  ${(ms / QUERIES.length).toFixed(1)} ms/query`);
}

const store = { findByIntentHash: (h: string) => procedures.filter((p) => p.intentHash === h), listByProject: () => procedures };
await score("lexical (today)", async (query) => recallProcedure(store, { query, projectId: "p", repoRoot: "/r" })?.id);
for (const [label, embedder] of [["hybrid + hashing", new HashingEmbedder() as Embedder], ["hybrid + ONNX", await loadOnnxEmbedder()]] as const) {
  if (!embedder) { console.log(`${label.padEnd(22)} not available`); continue; }
  const retriever = new Retriever(embedder);
  await score(label, async (query) => (await retriever.search(procedures, query))[0]?.procedure.id);
  retriever.close();
}

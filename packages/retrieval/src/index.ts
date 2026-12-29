// Finds the stored memory for a task: exact match, keyword search (FTS5) and vector similarity, fused by reciprocal rank.
import { DatabaseSync } from "node:sqlite";
import { hashIntent, intentTokens, lexicalMatches, procedureText, recallable, type Procedure, type RecallQuery } from "@loopmind/core";
import { cosine, HashingEmbedder, loadOnnxEmbedder, type Embedder } from "./embedder.js";

export { cosine, HashingEmbedder, loadOnnxEmbedder, type Embedder } from "./embedder.js";
export { chooseMemory, type MemoryRequest } from "./choose.js";

/** Reciprocal rank fusion constant: the usual value, so a first place is worth about twice a fortieth. */
const RRF_K = 60;
/**
 * A vector match with too few shared keywords to pass the keyword gate must be this close, and must lead the
 * runner-up by `VECTOR_MARGIN`. Calibrated on tests/retrieval: paraphrases reached 0.25-0.58 and unrelated tasks
 * stayed at or under 0.38 with margins of 0.14 or less. Spelling-only vectors are less trustworthy, so they ask more.
 */
const VECTOR_MIN = { semantic: 0.4, spelling: 0.8 };
const VECTOR_MARGIN = 0.15;
const LIST_LIMIT = 10;

export interface Ranked {
  procedure: Procedure;
  score: number;
  /** Where the memory ranked in each list that contained it, for `loopmind recall --explain`. */
  signals: { exact?: boolean; lexical?: number; keyword?: number; vector?: number; cosine?: number; trust: number; recency: number };
}

interface Index {
  key: string;
  db: DatabaseSync;
  byRowid: Map<number, Procedure>;
  vectors: Map<string, Float32Array>;
}

const signature = (procedures: Procedure[]) => procedures.map((p) => `${p.id}:${p.updatedAt}`).sort().join("|");

/** Cheap ranking signals: how much the memory has earned trust, and how recent it is. Both only nudge, never gate. */
function rankingFactor(p: Procedure, now: Date): { factor: number; trust: number; recency: number } {
  const trust = 0.5 + 0.5 * Math.max(0, Math.min(1, p.trust.confidence));
  const ageDays = Math.max(0, (now.getTime() - Date.parse(p.updatedAt)) / 86_400_000);
  const recency = 1 - Math.min(0.2, (ageDays / 365) * 0.2);
  return { factor: trust * recency, trust, recency };
}

export class Retriever {
  private index: Index | undefined;

  constructor(private embedder: Embedder = new HashingEmbedder()) {}

  get embedderId(): string {
    return this.embedder.id;
  }

  /** Switches to a better embedder once it has loaded. The vector cache is dropped because the dimensions may differ. */
  useEmbedder(embedder: Embedder): void {
    this.embedder = embedder;
    this.index?.db.close();
    this.index = undefined;
  }

  private async build(procedures: Procedure[]): Promise<Index> {
    const key = `${this.embedder.id}#${signature(procedures)}`;
    if (this.index?.key === key) return this.index;
    this.index?.db.close();
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE VIRTUAL TABLE docs USING fts5(text)");
    const insert = db.prepare("INSERT INTO docs (rowid, text) VALUES (?, ?)");
    const byRowid = new Map<number, Procedure>();
    const vectors = new Map<string, Float32Array>();
    let rowid = 1;
    for (const procedure of procedures) {
      insert.run(rowid, [...intentTokens(procedureText(procedure))].join(" "));
      byRowid.set(rowid++, procedure);
      vectors.set(procedure.id, await this.embedder.embed(procedureText(procedure)));
    }
    this.index = { key, db, byRowid, vectors };
    return this.index;
  }

  /** Ranked memories for a query, best first. Empty when nothing is close enough: silence beats a weak guess. */
  async search(procedures: Procedure[], query: string, options: { now?: Date } = {}): Promise<Ranked[]> {
    const now = options.now ?? new Date();
    const live = procedures.filter(recallable);
    if (live.length === 0 || intentTokens(query).size === 0) return [];

    const exactHash = hashIntent(query);
    const exact = live.filter((p) => p.intentHash === exactHash);
    if (exact.length > 0) {
      return exact.map((procedure) => ({ procedure, score: 1, signals: { exact: true, ...extra(procedure, now) } }));
    }

    const index = await this.build(live);
    const queryVector = await this.embedder.embed(query);

    const lexical = lexicalMatches(live, query);
    const keyword = this.keywordRanks(index, query);
    const similarity = live
      .map((procedure) => ({ procedure, cosine: cosine(queryVector, index.vectors.get(procedure.id)!) }))
      .sort((a, b) => b.cosine - a.cosine);

    const vectorMin = this.embedder.semantic ? VECTOR_MIN.semantic : VECTOR_MIN.spelling;
    const eligible = new Set<string>(lexical.map((m) => m.procedure.id));
    const [first, second] = similarity;
    if (first && first.cosine >= vectorMin && first.cosine - (second?.cosine ?? 0) >= VECTOR_MARGIN) eligible.add(first.procedure.id);
    if (eligible.size === 0) return [];

    const rrf = new Map<string, { score: number; lexical?: number; keyword?: number; vector?: number; cosine?: number }>();
    const credit = (id: string, rank: number, field: "lexical" | "keyword" | "vector") => {
      const entry = rrf.get(id) ?? { score: 0 };
      entry.score += 1 / (RRF_K + rank);
      entry[field] = rank;
      rrf.set(id, entry);
    };
    lexical.slice(0, LIST_LIMIT).forEach((m, i) => credit(m.procedure.id, i + 1, "lexical"));
    keyword.filter((id) => eligible.has(id)).slice(0, LIST_LIMIT).forEach((id, i) => credit(id, i + 1, "keyword"));
    similarity.filter((s) => eligible.has(s.procedure.id)).slice(0, LIST_LIMIT).forEach((s, i) => {
      credit(s.procedure.id, i + 1, "vector");
      rrf.get(s.procedure.id)!.cosine = Math.round(s.cosine * 100) / 100;
    });

    const byId = new Map(live.map((p) => [p.id, p]));
    return [...rrf.entries()]
      .map(([id, entry]) => {
        const procedure = byId.get(id)!;
        const { factor, trust, recency } = rankingFactor(procedure, now);
        return {
          procedure,
          score: entry.score * factor,
          signals: { ...(entry.lexical ? { lexical: entry.lexical } : {}), ...(entry.keyword ? { keyword: entry.keyword } : {}), ...(entry.vector ? { vector: entry.vector } : {}), ...(entry.cosine !== undefined ? { cosine: entry.cosine } : {}), trust, recency },
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  private keywordRanks(index: Index, query: string): string[] {
    const tokens = [...intentTokens(query)];
    if (tokens.length === 0) return [];
    const match = tokens.map((t) => `"${t.replaceAll('"', "")}"`).join(" OR ");
    const rows = index.db.prepare("SELECT rowid FROM docs WHERE docs MATCH ? ORDER BY bm25(docs) LIMIT ?").all(match, LIST_LIMIT) as Array<{ rowid: number }>;
    return rows.map((r) => index.byRowid.get(r.rowid)?.id).filter((id): id is string => id !== undefined);
  }

  close(): void {
    this.index?.db.close();
    this.index = undefined;
  }
}

function extra(procedure: Procedure, now: Date): { trust: number; recency: number } {
  const { trust, recency } = rankingFactor(procedure, now);
  return { trust, recency };
}

interface Listable {
  listByProject(projectId: string, repoRoot: string): Procedure[];
}

/** The memory for a task, or undefined. The same contract as `recallProcedure`, with hybrid retrieval behind it. */
export async function recallHybrid(store: Listable, request: RecallQuery, retriever: Retriever): Promise<Procedure | undefined> {
  const ranked = await retriever.search(store.listByProject(request.projectId, request.repoRoot), request.query);
  return ranked.find((r) => !request.skip?.(r.procedure))?.procedure;
}

let shared: Retriever | undefined;

/**
 * One retriever per process, so the index and a loaded model stay resident between recalls. It starts with the
 * hashing embedder and, when asked (`onnx: true` or LOOPMIND_ONNX=1), upgrades itself in the background once the
 * ONNX model has loaded. Off by default: it is a one-time download and a resident model.
 */
export function sharedRetriever(options: { onnx?: boolean } = {}): Retriever {
  if (!shared) {
    shared = new Retriever();
    if (options.onnx === true || process.env.LOOPMIND_ONNX === "1") {
      void loadOnnxEmbedder().then((embedder) => {
        if (embedder) shared?.useEmbedder(embedder);
      });
    }
  }
  return shared;
}

import { describe, expect, it } from "vitest";
import { hashIntent, type Procedure } from "@loopmind/core";
import { cosine, HashingEmbedder, Retriever, recallHybrid, type Embedder } from "./index.js";

function memory(id: string, intent: string, over: Partial<Procedure> = {}): Procedure {
  const now = new Date().toISOString();
  return {
    id, intent, intentHash: hashIntent(intent), scope: { projectId: "p", repoRoot: "/r" }, parameters: [], steps: [], filesTouched: [],
    dependenciesTouched: [], verification: { command: "npm test", exitCode: 0, relevanceChecked: true }, preconditions: [], sourceTraceRefs: [],
    trust: { confidence: 0.6, verifiedReuseSuccesses: 0, verifiedReuseFailures: 0, manualPin: false, manualRejection: false },
    lifecycleState: "verified", version: 1, createdAt: now, updatedAt: now, ...over,
  };
}

/** A pretend semantic model: concepts, not words. Enough to test the vector path without downloading a model. */
const concepts: Record<string, number> = { purge: 0, clear: 0, cache: 0, stored: 0, language: 1, locale: 1, popup: 2, version: 3, release: 3 };
const fakeSemantic: Embedder = {
  id: "fake",
  semantic: true,
  embed: (text) => {
    const v = new Float32Array(4);
    for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) if (w in concepts) v[concepts[w]!]! += 1;
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  },
};

const MEMORIES = [
  memory("cache", "Purge the cache when the locale changes"),
  memory("popup", "Show the version in the popup"),
  memory("lint", "Make the lint step fail on warnings"),
];

describe("Retriever", () => {
  it("returns the memory for the exact same task first", async () => {
    const r = new Retriever();
    const [top] = await r.search(MEMORIES, "Show the version in the popup");
    expect(top?.procedure.id).toBe("popup");
    expect(top?.signals.exact).toBe(true);
    r.close();
  });

  it("finds a task in other words through keywords, and reports which signals matched", async () => {
    const r = new Retriever();
    const [top] = await r.search(MEMORIES, "the lint step should fail when there are warnings");
    expect(top?.procedure.id).toBe("lint");
    expect(top?.signals.lexical).toBe(1);
    expect(top?.signals.keyword).toBe(1);
    r.close();
  });

  it("says nothing for an unrelated task", async () => {
    const r = new Retriever();
    expect(await r.search(MEMORIES, "write a csv export for users")).toEqual([]);
    expect(await r.search(MEMORIES, "")).toEqual([]);
    r.close();
  });

  it("finds a paraphrase with no shared words only when the embedder understands meaning", async () => {
    const hashing = new Retriever(new HashingEmbedder());
    expect(await hashing.search(MEMORIES, "clear stored entries on language switch")).toEqual([]);

    const semantic = new Retriever(fakeSemantic);
    const [top] = await semantic.search(MEMORIES, "clear stored entries on language switch");
    expect(top?.procedure.id).toBe("cache");
    expect(top?.signals.vector).toBe(1);
    expect(top?.signals.keyword).toBeUndefined();
    hashing.close();
    semantic.close();
  });

  it("requires a vector-only match to lead the runner-up", async () => {
    const r = new Retriever(fakeSemantic);
    // "clear popup" sits between the cache memory and the popup memory (cosine 0.63 vs 0.50): no clear winner, so no answer.
    expect(await r.search(MEMORIES, "clear popup")).toEqual([]);
    r.close();
  });

  it("never returns stale, degraded, superseded or rejected memories", async () => {
    const r = new Retriever();
    for (const state of ["stale", "degraded", "superseded", "rejected"] as const) {
      expect(await r.search([memory("x", "Make the lint step fail on warnings", { lifecycleState: state })], "make the lint step fail on warnings")).toEqual([]);
      expect(await r.search([memory("x", "Make the lint step fail on warnings", { lifecycleState: state })], "lint step fail warnings ci")).toEqual([]);
    }
    r.close();
  });

  it("prefers the memory with more earned trust when two match equally well", async () => {
    const r = new Retriever();
    const twins = [
      memory("weak", "Fix the pagination so the last page is not skipped", { trust: { confidence: 0.1, verifiedReuseSuccesses: 0, verifiedReuseFailures: 3, manualPin: false, manualRejection: false } }),
      memory("strong", "Fix the pagination so the last page is never skipped", { trust: { confidence: 0.95, verifiedReuseSuccesses: 4, verifiedReuseFailures: 0, manualPin: false, manualRejection: false } }),
    ];
    const ranked = await r.search(twins, "pagination skips the last page");
    expect(ranked.map((x) => x.procedure.id)).toEqual(["strong", "weak"]);
    expect(ranked[0]!.signals.trust).toBeGreaterThan(ranked[1]!.signals.trust);
    r.close();
  });

  it("rebuilds its index when memories change", async () => {
    const r = new Retriever();
    expect(await r.search([], "lint step warnings")).toEqual([]);
    expect((await r.search(MEMORIES, "lint step should fail on warnings"))[0]?.procedure.id).toBe("lint");
    expect(await r.search(MEMORIES.filter((m) => m.id !== "lint"), "lint step should fail on warnings")).toEqual([]);
    r.close();
  });
});

describe("recallHybrid", () => {
  it("honors the caller's skip and takes the next best memory", async () => {
    const r = new Retriever();
    const store = { listByProject: () => [memory("a", "Fix the pagination so the last page is not skipped"), memory("b", "Fix the pagination so the final page is not skipped either")] };
    const best = await recallHybrid(store, { query: "pagination skips the last page", projectId: "p", repoRoot: "/r" }, r);
    const next = await recallHybrid(store, { query: "pagination skips the last page", projectId: "p", repoRoot: "/r", skip: (p) => p.id === best?.id }, r);
    expect(best?.id).toBeDefined();
    expect(next?.id).not.toBe(best?.id);
    r.close();
  });
});

describe("HashingEmbedder", () => {
  it("scores near-spellings above unrelated text", () => {
    const e = new HashingEmbedder();
    const a = e.embed("localization of the popup");
    expect(cosine(a, e.embed("localisation of the popup"))).toBeGreaterThan(cosine(a, e.embed("database migration runner")));
    expect(cosine(a, a)).toBeCloseTo(1, 5);
  });
});

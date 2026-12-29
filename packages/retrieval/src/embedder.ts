// Turns text into vectors. The hashing embedder always works offline; an ONNX model is used when it is installed.

export interface Embedder {
  readonly id: string;
  /** True when similar meaning (not just similar spelling) gives similar vectors. */
  readonly semantic: boolean;
  embed(text: string): Promise<Float32Array> | Float32Array;
}

const DIMS = 256;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Feature hashing of words and character trigrams into a fixed-size, length-normalized vector. It sees spelling,
 * not meaning, so it catches "localisation" vs "localization" or "cache key" vs "cache keys", but not "purge" vs "clear".
 */
export class HashingEmbedder implements Embedder {
  readonly id = "hashing-256";
  readonly semantic = false;

  embed(text: string): Float32Array {
    const vector = new Float32Array(DIMS);
    const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const add = (feature: string, weight: number) => {
      const h = hash(feature);
      vector[h % DIMS]! += (h & 0x100 ? -1 : 1) * weight;
    };
    for (const word of words) {
      add(`w:${word}`, 1);
      const padded = `^${word}$`;
      for (let i = 0; i + 3 <= padded.length; i++) add(`t:${padded.slice(i, i + 3)}`, 0.5);
    }
    return normalize(vector);
  }
}

export function normalize(vector: Float32Array): Float32Array {
  let sum = 0;
  for (const x of vector) sum += x * x;
  const length = Math.sqrt(sum);
  if (length === 0) return vector;
  for (let i = 0; i < vector.length; i++) vector[i]! /= length;
  return vector;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += a[i]! * b[i]!;
  return dot;
}

const MODEL = "Xenova/all-MiniLM-L6-v2";
let resident: Promise<Embedder | undefined> | undefined;

/**
 * Loads a small sentence-embedding model once and keeps it in memory for the life of the process. Returns undefined
 * when `@huggingface/transformers` is not installed or the model cannot be loaded, so callers fall back to hashing.
 * The first call may download the model (about 25 MB); every later call returns the same loaded instance.
 */
export function loadOnnxEmbedder(): Promise<Embedder | undefined> {
  resident ??= (async () => {
    try {
      const moduleName = "@huggingface/transformers";
      const { pipeline } = (await import(moduleName)) as {
        pipeline: (task: string, model: string, options?: object) => Promise<(text: string, options: object) => Promise<{ data: Float32Array }>>;
      };
      const extract = await pipeline("feature-extraction", MODEL, { dtype: "fp32" });
      const embedder: Embedder = {
        id: MODEL,
        semantic: true,
        embed: async (text) => normalize(Float32Array.from((await extract(text, { pooling: "mean", normalize: true })).data)),
      };
      return embedder;
    } catch {
      return undefined;
    }
  })();
  return resident;
}

/**
 * Vector channel for hybrid retrieval.
 *
 * ---------------------------------------------------------------------------
 * DESIGN NOTE — why this embedding, and what it is not
 * ---------------------------------------------------------------------------
 * `LexicalProjectionEmbedding` is a deterministic, dependency-free embedding:
 * tokens, bigrams and character trigrams are hashed into a fixed-dimensional
 * space with signed random projections, IDF-style sublinear weighting, and L2
 * normalisation. Cosine similarity over it behaves like a smoothed, fuzzy bag
 * of features — it tolerates morphology, typos and word order in a way BM25
 * does not.
 *
 * It is NOT a trained neural sentence embedding, and this file does not pretend
 * otherwise. It was chosen because it gives a real, exercised vector-search
 * path with zero model downloads, so `npm install && npm run setup` works on a
 * fresh clone with no network and no API key.
 *
 * Paraphrase robustness — the thing a trained embedding buys you — is instead
 * supplied by LLM multi-query expansion in the retrieval orchestrator
 * (src/lib/retrieval/retriever.ts), which rewrites each question into several
 * retrieval queries before fusion.
 *
 * `EmbeddingProvider` is the extension point: swapping in Voyage, OpenAI or a
 * local ONNX MiniLM means implementing this one interface and re-running
 * ingestion. See README → "Known limitations".
 */
import crypto from "node:crypto";
import { config } from "@/lib/config";
import { bigrams, charTrigrams, tokenize } from "@/lib/retrieval/tokenize";

export interface EmbeddingProvider {
  readonly name: string;
  readonly dim: number;
  embed(text: string): Promise<Float32Array>;
  embedBatch(texts: string[]): Promise<Float32Array[]>;
}

/** Stable signed hash of a feature into [0, dim) with a ±1 sign. */
function hashFeature(feature: string, dim: number): { index: number; sign: number } {
  const digest = crypto.createHash("sha1").update(feature).digest();
  const index = ((digest.readUInt32BE(0) >>> 0) % dim) | 0;
  const sign = (digest[4]! & 1) === 0 ? 1 : -1;
  return { index, sign };
}

export class LexicalProjectionEmbedding implements EmbeddingProvider {
  readonly name = "lexical-projection-v1";
  readonly dim: number;

  constructor(dim = config.embeddings.dim) {
    this.dim = dim;
  }

  async embed(text: string): Promise<Float32Array> {
    return this.embedSync(text);
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => this.embedSync(t));
  }

  /** Synchronous variant — the maths is pure CPU, no IO. */
  embedSync(text: string): Float32Array {
    const vec = new Float32Array(this.dim);
    const terms = tokenize(text);

    const add = (feature: string, weight: number) => {
      const { index, sign } = hashFeature(feature, this.dim);
      vec[index] = vec[index]! + sign * weight;
    };

    // Term frequencies with sublinear damping, so a term repeated ten times
    // does not dominate the vector.
    const tf = new Map<string, number>();
    for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const [term, count] of tf) add(`w:${term}`, 1 + Math.log(count));

    // Bigrams capture short phrases ("merit scholarship", "sports award").
    for (const bg of bigrams(terms)) add(`b:${bg}`, 0.6);

    // Character trigrams give morphological and typo tolerance.
    const tri = new Map<string, number>();
    for (const g of charTrigrams(text.slice(0, 4000))) tri.set(g, (tri.get(g) ?? 0) + 1);
    for (const [g, count] of tri) add(`c:${g}`, 0.25 * (1 + Math.log(count)));

    // L2 normalise so cosine similarity reduces to a dot product.
    let norm = 0;
    for (let i = 0; i < vec.length; i += 1) norm += vec[i]! * vec[i]!;
    norm = Math.sqrt(norm);
    if (norm > 0) for (let i = 0; i < vec.length; i += 1) vec[i] = vec[i]! / norm;

    return vec;
  }
}

let provider: EmbeddingProvider | null = null;

export function getEmbeddingProvider(): EmbeddingProvider {
  provider ??= new LexicalProjectionEmbedding();
  return provider;
}

/** Test seam. */
export function setEmbeddingProvider(p: EmbeddingProvider | null): void {
  provider = p;
}

/** Cosine similarity for L2-normalised vectors (plain dot product). */
export function cosine(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i += 1) dot += a[i]! * b[i]!;
  return dot;
}

export function bufferToVector(buf: Buffer, dim: number): Float32Array {
  // Copy rather than view: better-sqlite3 buffers are not guaranteed aligned.
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) out[i] = buf.readFloatLE(i * 4);
  return out;
}

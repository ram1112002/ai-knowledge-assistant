/**
 * BM25 lexical index, built per organization and cached in memory.
 *
 * The index is rebuilt when the tenant's chunk set changes (tracked by a
 * fingerprint of chunk count + newest chunk id). For an MVP bounded at 10
 * documents x 20 pages per tenant this is a few hundred chunks — an in-memory
 * inverted index is both faster and simpler than an external vector database,
 * and it keeps tenant data in a per-tenant structure that cannot be queried
 * across organizations by construction.
 */
import { config } from "@/lib/config";
import { bigrams, tokenize } from "@/lib/retrieval/tokenize";

export interface IndexedChunk {
  id: string;
  documentId: string;
  filename: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  heading: string;
  text: string;
  embedding: Float32Array | null;
}

interface Posting {
  docIndex: number;
  tf: number;
}

export class Bm25Index {
  private readonly postings = new Map<string, Posting[]>();
  private readonly docLengths: number[] = [];
  private avgDocLength = 0;

  readonly chunks: IndexedChunk[];

  constructor(chunks: IndexedChunk[]) {
    this.chunks = chunks;

    chunks.forEach((chunk, docIndex) => {
      const terms = this.analyze(chunk);
      this.docLengths[docIndex] = terms.length;

      const tfMap = new Map<string, number>();
      for (const term of terms) tfMap.set(term, (tfMap.get(term) ?? 0) + 1);

      for (const [term, tf] of tfMap) {
        let list = this.postings.get(term);
        if (!list) {
          list = [];
          this.postings.set(term, list);
        }
        list.push({ docIndex, tf });
      }
    });

    const total = this.docLengths.reduce((a, b) => a + b, 0);
    this.avgDocLength = chunks.length > 0 ? total / chunks.length : 0;
  }

  /**
   * Field-weighted analysis: the section heading is repeated so that a query
   * matching a heading outranks an incidental body mention.
   */
  private analyze(chunk: IndexedChunk): string[] {
    const headingTerms = tokenize(chunk.heading);
    const filenameTerms = tokenize(chunk.filename.replace(/[_-]/g, " ").replace(/\.pdf$/i, ""));
    const bodyTerms = tokenize(chunk.text);
    return [
      ...bodyTerms,
      ...bigrams(bodyTerms),
      ...headingTerms, ...headingTerms, ...headingTerms, // heading boost (x3)
      ...bigrams(headingTerms),
      ...filenameTerms, ...filenameTerms,               // filename boost  (x2)
    ];
  }

  /** True when the term appears anywhere in this tenant's corpus. */
  hasTerm(term: string): boolean {
    return this.postings.has(term);
  }

  /** Document frequency of a term, for calibration outside this class. */
  documentFrequency(term: string): number {
    return this.postings.get(term)?.length ?? 0;
  }

  /** Public IDF, used to weight query terms when estimating coverage. */
  inverseDocumentFrequency(term: string): number {
    return this.idf(term);
  }

  private idf(term: string): number {
    const n = this.chunks.length;
    const df = this.postings.get(term)?.length ?? 0;
    if (df === 0) return 0;
    // BM25 "probabilistic" IDF with the standard +0.5 smoothing.
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  /** Returns raw BM25 scores for every chunk that matches at least one term. */
  search(query: string): Map<number, number> {
    const { bm25k1: k1, bm25b: b } = config.retrieval;
    const queryTerms = tokenize(query);
    const terms = [...queryTerms, ...bigrams(queryTerms)];
    const scores = new Map<number, number>();

    for (const term of terms) {
      const list = this.postings.get(term);
      if (!list) continue;
      const idf = this.idf(term);
      if (idf <= 0) continue;
      // Bigram matches are evidence of phrase proximity but shouldn't dominate.
      const termWeight = term.includes("_") ? 0.5 : 1;

      for (const { docIndex, tf } of list) {
        const dl = this.docLengths[docIndex] ?? 0;
        const denom = tf + k1 * (1 - b + (b * dl) / (this.avgDocLength || 1));
        const contribution = (idf * (tf * (k1 + 1))) / (denom || 1);
        scores.set(docIndex, (scores.get(docIndex) ?? 0) + contribution * termWeight);
      }
    }

    return scores;
  }

  get size(): number {
    return this.chunks.length;
  }
}

/**
 * Hybrid retrieval orchestrator.
 *
 * Channels
 * --------
 *   lexical : BM25 over heading-weighted, stemmed terms + bigrams
 *   dense   : cosine similarity over stored chunk vectors (see embeddings.ts)
 *
 * Fusion
 * ------
 * Reciprocal Rank Fusion. RRF combines rankings rather than raw scores, so the
 * two channels do not need score calibration against each other — it is robust
 * and has one interpretable knob (k).
 *
 * Multi-query
 * -----------
 * `retrieve()` accepts several queries (the original question plus LLM-written
 * retrieval queries from the decomposition step). Each query is run through
 * both channels and all rankings are fused together. This is what supplies
 * paraphrase robustness without a trained embedding model.
 *
 * Every entry point requires `orgId`, and the index it builds is loaded from
 * `listChunksForOrg(orgId)` — a tenant's index can only ever contain that
 * tenant's chunks.
 */
import { config } from "@/lib/config";
import { countChunks, listChunksForOrg } from "@/lib/db/repositories";
import { Bm25Index, type IndexedChunk } from "@/lib/retrieval/bm25";
import { contentTerms, tokenize } from "@/lib/retrieval/tokenize";
import { bufferToVector, cosine, getEmbeddingProvider } from "@/lib/retrieval/embeddings";

export interface RetrievedChunk {
  id: string;
  documentId: string;
  filename: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  heading: string;
  text: string;
  /** Fused relevance score, normalised to 0..1 across the result set. */
  score: number;
  channels: { lexical?: number; dense?: number };
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  /** Highest fused score before normalisation — drives the groundedness gate. */
  topRawScore: number;
  /** 0..1 confidence that the knowledge base actually covers the question. */
  coverage: number;
  stats: {
    orgChunkCount: number;
    queriesRun: number;
    lexicalHits: number;
    denseHits: number;
    denseChannelAvailable: boolean;
  };
}

// -----------------------------------------------------------------------------
// Per-tenant index cache
// -----------------------------------------------------------------------------

interface CacheEntry {
  fingerprint: string;
  index: Bm25Index;
}

const indexCache = new Map<string, CacheEntry>();

function fingerprint(orgId: string): string {
  // Cheap invalidation signal: any upload or delete changes the chunk count.
  return `${orgId}:${countChunks(orgId)}`;
}

function getIndex(orgId: string): Bm25Index {
  const fp = fingerprint(orgId);
  const cached = indexCache.get(orgId);
  if (cached && cached.fingerprint === fp) return cached.index;

  const rows = listChunksForOrg(orgId);
  const chunks: IndexedChunk[] = rows.map((row) => ({
    id: row.id,
    documentId: row.document_id,
    filename: row.filename,
    chunkIndex: row.chunk_index,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    heading: row.heading,
    text: row.text,
    embedding:
      row.embedding && row.embedding_dim
        ? bufferToVector(row.embedding, row.embedding_dim)
        : null,
  }));

  const index = new Bm25Index(chunks);
  indexCache.set(orgId, { fingerprint: fp, index });
  return index;
}

/** Clears a tenant's cached index. Called after upload/delete. */
export function invalidateIndex(orgId: string): void {
  indexCache.delete(orgId);
}

export function clearAllIndexes(): void {
  indexCache.clear();
}

// -----------------------------------------------------------------------------
// Fusion
// -----------------------------------------------------------------------------

function rankedIndices(scores: Map<number, number>, depth: number): number[] {
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, depth)
    .map(([docIndex]) => docIndex);
}

export interface RetrieveOptions {
  /** Additional retrieval queries (e.g. LLM-written sub-queries). */
  extraQueries?: string[];
  topK?: number;
  /**
   * Pull in the chunks immediately before/after each hit. Policy clauses are
   * often split across a boundary ("...provided that:" / the conditions).
   */
  expandNeighbours?: boolean;
}

export async function retrieve(
  orgId: string,
  question: string,
  options: RetrieveOptions = {},
): Promise<RetrievalResult> {
  const topK = options.topK ?? config.retrieval.topK;
  const { channelDepth, rrfK, lexicalWeight, denseWeight } = config.retrieval;

  const index = getIndex(orgId);
  if (index.size === 0) {
    return {
      chunks: [],
      topRawScore: 0,
      coverage: 0,
      stats: {
        orgChunkCount: 0,
        queriesRun: 0,
        lexicalHits: 0,
        denseHits: 0,
        denseChannelAvailable: false,
      },
    };
  }

  const queries = [question, ...(options.extraQueries ?? [])]
    .map((q) => q.trim())
    .filter((q) => q.length > 1);
  if (queries.length === 0) queries.push(question);

  const embedder = getEmbeddingProvider();
  const denseAvailable =
    config.embeddings.enabled && index.chunks.some((c) => c.embedding !== null);

  // docIndex -> fused RRF score
  const fused = new Map<number, number>();
  const channelDetail = new Map<number, { lexical?: number; dense?: number }>();
  let lexicalHits = 0;
  let denseHits = 0;

  // The primary question's full lexical score distribution. Its SHAPE is an
  // out-of-domain signal: see computeCoverage.
  let primaryLexicalScores: Map<number, number> = new Map();

  const note = (docIndex: number, channel: "lexical" | "dense", raw: number) => {
    const entry = channelDetail.get(docIndex) ?? {};
    entry[channel] = Math.max(entry[channel] ?? 0, raw);
    channelDetail.set(docIndex, entry);
  };

  for (const [queryPos, query] of queries.entries()) {
    // The original question is weighted above generated sub-queries.
    const queryWeight = queryPos === 0 ? 1 : 0.75;

    // ---- lexical channel -------------------------------------------------
    const lexicalScores = index.search(query);
    if (queryPos === 0) primaryLexicalScores = lexicalScores;
    const lexicalRanking = rankedIndices(lexicalScores, channelDepth);
    lexicalHits += lexicalRanking.length;
    lexicalRanking.forEach((docIndex, rank) => {
      const rrf = (lexicalWeight * queryWeight) / (rrfK + rank + 1);
      fused.set(docIndex, (fused.get(docIndex) ?? 0) + rrf);
      note(docIndex, "lexical", lexicalScores.get(docIndex) ?? 0);
    });

    // ---- dense channel ---------------------------------------------------
    if (denseAvailable) {
      const queryVector = await embedder.embed(query);
      const denseScores = new Map<number, number>();
      index.chunks.forEach((chunk, docIndex) => {
        if (!chunk.embedding) return;
        const sim = cosine(queryVector, chunk.embedding);
        if (sim > 0.02) denseScores.set(docIndex, sim);
      });
      const denseRanking = rankedIndices(denseScores, channelDepth);
      denseHits += denseRanking.length;
      denseRanking.forEach((docIndex, rank) => {
        const rrf = (denseWeight * queryWeight) / (rrfK + rank + 1);
        fused.set(docIndex, (fused.get(docIndex) ?? 0) + rrf);
        note(docIndex, "dense", denseScores.get(docIndex) ?? 0);
      });
    }
  }

  let selected = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, topK);

  // ---- neighbour expansion -------------------------------------------------
  if (options.expandNeighbours !== false && selected.length > 0) {
    const chosen = new Set(selected.map(([i]) => i));
    const byDoc = new Map<string, number[]>();
    index.chunks.forEach((c, i) => {
      const list = byDoc.get(c.documentId) ?? [];
      list.push(i);
      byDoc.set(c.documentId, list);
    });

    const additions: Array<[number, number]> = [];
    for (const [docIndex, score] of selected) {
      const chunk = index.chunks[docIndex]!;
      const siblings = byDoc.get(chunk.documentId) ?? [];
      const pos = siblings.indexOf(docIndex);
      for (const offset of [-1, 1]) {
        const neighbourIdx = siblings[pos + offset];
        if (neighbourIdx === undefined || chosen.has(neighbourIdx)) continue;
        // Neighbours inherit a damped share of the anchor's score so they sit
        // below genuine hits but above noise.
        additions.push([neighbourIdx, score * 0.35]);
        chosen.add(neighbourIdx);
      }
    }
    selected = [...selected, ...additions].sort((a, b) => b[1] - a[1]).slice(0, topK + 3);
  }

  const topRawScore = selected[0]?.[1] ?? 0;
  const maxScore = topRawScore || 1;

  const chunks: RetrievedChunk[] = selected.map(([docIndex, score]) => {
    const chunk = index.chunks[docIndex]!;
    return {
      id: chunk.id,
      documentId: chunk.documentId,
      filename: chunk.filename,
      chunkIndex: chunk.chunkIndex,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      heading: chunk.heading,
      text: chunk.text,
      score: Number((score / maxScore).toFixed(4)),
      channels: channelDetail.get(docIndex) ?? {},
    };
  });

  return {
    chunks,
    topRawScore,
    coverage: computeCoverage({ index, question, chunks, primaryLexicalScores }),
    stats: {
      orgChunkCount: index.size,
      queriesRun: queries.length,
      lexicalHits,
      denseHits,
      denseChannelAvailable: denseAvailable,
    },
  };
}

/**
 * Estimates, on a 0..1 scale, whether this tenant's knowledge base actually
 * covers the question. This is the input to the grounding gate, so it has to
 * measure ABSOLUTE match quality, not rank position.
 *
 * Why not use the fused RRF score: RRF encodes ordering only. Something is
 * always ranked first, so a rank-derived score saturates for every query —
 * including "who won the football match last night?". The absolute channel
 * scores do discriminate, so coverage is built from three of them:
 *
 *   evidenceTermCoverage (0.50)  Of the question's content-bearing terms,
 *                         weighted by how distinctive each one is, what share
 *                         actually appear in the passages we retrieved? This is
 *                         the dominant signal: an off-topic question is largely
 *                         made of words the evidence does not contain.
 *   lexicalQuality (0.22) Top BM25 score, saturating — how strongly the best
 *                         passage matches.
 *   denseQuality   (0.13) Top cosine similarity, saturating.
 *   distinctiveness(0.15) Shape of the score distribution (see below).
 *
 * Cross-channel agreement on the best passage applies a final modest bonus.
 */
function computeCoverage(input: {
  index: Bm25Index;
  question: string;
  chunks: RetrievedChunk[];
  primaryLexicalScores: Map<number, number>;
}): number {
  const { index, question, chunks, primaryLexicalScores } = input;
  if (chunks.length === 0) return 0;

  // ---- evidence term coverage --------------------------------------------
  // "What share of the question's information content did we actually find?"
  //
  // Each content-bearing query term is weighted by how distinctive it is. A
  // term the corpus has never seen gets the MAXIMUM weight, because a missing
  // distinctive term ("pension", "parking") is the strongest possible evidence
  // that the knowledge base does not cover the question. The score is the share
  // of that total weight found in the passages actually retrieved.
  const queryTerms = contentTerms(question);
  const retrievedVocabulary = new Set<string>();
  for (const chunk of chunks.slice(0, 3)) {
    for (const term of tokenize(chunk.text)) retrievedVocabulary.add(term);
  }

  const maxWeight = Math.log(1 + index.size);
  let weightTotal = 0;
  let weightFound = 0;

  for (const term of queryTerms) {
    const df = index.documentFrequency(term);
    const weight = df === 0 ? maxWeight : Math.log(1 + index.size / df);
    weightTotal += weight;
    if (retrievedVocabulary.has(term)) weightFound += weight;
  }

  const evidenceTermCoverage = weightTotal === 0 ? 0 : weightFound / weightTotal;

  // ---- lexical and dense quality of the best passage ---------------------
  const topLexical = Math.max(0, ...chunks.map((c) => c.channels.lexical ?? 0));
  const topDense = Math.max(0, ...chunks.map((c) => c.channels.dense ?? 0));

  // Saturating maps. The reference points are calibrated against the bundled
  // question set: a solid in-domain BM25 hit scores ~5-7, an incidental
  // keyword collision ~1-3; a solid dense hit ~0.25-0.35, noise below ~0.12.
  const lexicalQuality = topLexical / (topLexical + 4.5);
  const denseQuality = topDense / (topDense + 0.22);

  // ---- distinctiveness: the shape of the score distribution --------------
  // An on-topic question produces ONE clearly-best passage. An off-topic
  // question made of otherwise-common words matches many passages about
  // equally. Peakedness is therefore an out-of-domain signal independent of
  // vocabulary, and it separates the hard cases that term presence alone
  // cannot: "which items will Harborline never carry" is peaked (one clause
  // governs it), "employee pension contribution rate" is flat (the words are
  // scattered across the corpus but nothing governs the question).
  const distinctiveness = computeDistinctiveness(primaryLexicalScores);

  const base =
    0.50 * evidenceTermCoverage +
    0.22 * lexicalQuality +
    0.13 * denseQuality +
    0.15 * distinctiveness;

  // Agreement bonus: the best passage was found by both channels.
  const top = chunks[0]!;
  const agreement =
    (top.channels.lexical ?? 0) > 0.5 && (top.channels.dense ?? 0) > 0.1 ? 1.08 : 1;

  return Number(Math.max(0, Math.min(1, base * agreement)).toFixed(4));
}

/**
 * How much the best lexical match stands out from the rest of the field, on a
 * 0..1 scale. 1 means one passage matched and nothing else did; values near 0
 * mean every matching passage scored about the same.
 */
function computeDistinctiveness(scores: Map<number, number>): number {
  const values = [...scores.values()].filter((v) => v > 0).sort((a, b) => b - a);
  if (values.length === 0) return 0;
  // A single match is maximally distinctive.
  if (values.length === 1) return 1;

  const top = values[0]!;
  if (top <= 0) return 0;

  const rest = values.slice(1);
  const mean = rest.reduce((a, b) => a + b, 0) / rest.length;

  // Relative gap between the winner and the typical competitor.
  return Math.max(0, Math.min(1, (top - mean) / top));
}

/**
 * RETRIEVAL: lexical channel, vector channel, fusion and the groundedness
 * estimate that the answer gate depends on.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "@/lib/config";
import { retrieve } from "@/lib/retrieval/retriever";
import { Bm25Index, type IndexedChunk } from "@/lib/retrieval/bm25";
import {
  LexicalProjectionEmbedding,
  bufferToVector,
  cosine,
} from "@/lib/retrieval/embeddings";
import { bigrams, charTrigrams, contentTerms, stem, tokenize } from "@/lib/retrieval/tokenize";
import type { OrganizationRow } from "@/lib/db/types";
import { resetDatabase, seedSampleOrg, teardown } from "./helpers";

let northfield: OrganizationRow;
let harborline: OrganizationRow;

beforeAll(async () => {
  resetDatabase();
  northfield = await seedSampleOrg("northfield");
  harborline = await seedSampleOrg("harborline");
}, 120_000);

afterAll(() => teardown());

// -----------------------------------------------------------------------------
// Text analysis
// -----------------------------------------------------------------------------

describe("tokenizer", () => {
  it("normalises, stems and drops stopwords", () => {
    expect(tokenize("The scholarships are awarded annually")).toEqual([
      "scholarship",
      "award",
      "annually",
    ]);
  });

  it("keeps numbers, decimals and single digits", () => {
    expect(tokenize("GPA of 3.5 in year 2")).toContain("3.5");
    expect(tokenize("GPA of 3.5 in year 2")).toContain("2");
  });

  it("keeps the modal and negation words that carry policy logic", () => {
    const terms = tokenize("students must not hold both awards unless approved");
    expect(terms).toContain("must");
    expect(terms).toContain("not");
    expect(terms).toContain("unless");
  });

  it("stems plurals and gerunds conservatively", () => {
    expect(stem("scholarships")).toBe("scholarship");
    expect(stem("policies")).toBe("policy");
    expect(stem("shipping")).toBe("shipp");
    expect(stem("class")).toBe("class");
    expect(stem("status")).toBe("status");
  });

  it("builds adjacent bigrams", () => {
    expect(bigrams(["merit", "scholarship", "gpa"])).toEqual([
      "merit_scholarship",
      "scholarship_gpa",
    ]);
  });

  it("builds character trigrams", () => {
    const grams = charTrigrams("gpa");
    expect(grams).toContain("gpa");
    expect(grams.length).toBeGreaterThan(1);
  });

  it("contentTerms strips interrogatives and pronouns", () => {
    const terms = contentTerms("What is the refund policy for my damaged order?");
    expect(terms).not.toContain("what");
    expect(terms).not.toContain("my");
    expect(terms).toContain("refund");
    expect(terms).toContain("policy");
    expect(terms).toContain("damag");
  });
});

// -----------------------------------------------------------------------------
// BM25
// -----------------------------------------------------------------------------

function chunk(id: string, text: string, heading = "", filename = "Doc.pdf"): IndexedChunk {
  return {
    id,
    documentId: "doc1",
    filename,
    chunkIndex: Number(id.slice(1)),
    pageStart: 1,
    pageEnd: 1,
    heading,
    text,
    embedding: null,
  };
}

describe("BM25 index", () => {
  const index = new Bm25Index([
    chunk("c0", "The merit scholarship requires a cumulative GPA of at least 3.5", "MERIT SCHOLARSHIP"),
    chunk("c1", "The sports scholarship requires a cumulative GPA of at least 2.8", "SPORTS SCHOLARSHIP"),
    chunk("c2", "Library books may be borrowed for twenty-one days", "LIBRARY"),
  ]);

  it("ranks the relevant chunk first", () => {
    const scores = index.search("merit scholarship GPA");
    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    expect(ranked[0]?.[0]).toBe(0);
  });

  it("distinguishes between near-identical chunks via the discriminating term", () => {
    const sports = index.search("sports scholarship");
    const ranked = [...sports.entries()].sort((a, b) => b[1] - a[1]);
    expect(ranked[0]?.[0]).toBe(1);
  });

  it("returns nothing for terms the corpus does not contain", () => {
    expect(index.search("helicopter avionics").size).toBe(0);
  });

  it("weights heading matches above incidental body matches", () => {
    const withHeading = new Bm25Index([
      chunk("c0", "unrelated filler text about administration", "REFUND POLICY"),
      chunk("c1", "we mention refund once in passing here somewhere", ""),
    ]);
    const scores = withHeading.search("refund policy");
    expect((scores.get(0) ?? 0)).toBeGreaterThan(scores.get(1) ?? 0);
  });

  it("exposes vocabulary and document frequency for calibration", () => {
    expect(index.hasTerm("scholarship")).toBe(true);
    expect(index.hasTerm("helicopter")).toBe(false);
    expect(index.documentFrequency("scholarship")).toBe(2);
    expect(index.documentFrequency("helicopter")).toBe(0);
    expect(index.inverseDocumentFrequency("library")).toBeGreaterThan(
      index.inverseDocumentFrequency("scholarship"),
    );
  });

  it("handles an empty corpus without throwing", () => {
    const empty = new Bm25Index([]);
    expect(empty.size).toBe(0);
    expect(empty.search("anything").size).toBe(0);
  });
});

// -----------------------------------------------------------------------------
// Vector channel
// -----------------------------------------------------------------------------

describe("embeddings", () => {
  const embedder = new LexicalProjectionEmbedding(384);

  it("produces L2-normalised vectors of the configured dimension", () => {
    const vector = embedder.embedSync("merit scholarship eligibility");
    expect(vector).toHaveLength(384);

    let norm = 0;
    for (const v of vector) norm += v * v;
    expect(Math.abs(Math.sqrt(norm) - 1)).toBeLessThan(1e-5);
  });

  it("is deterministic", () => {
    const a = embedder.embedSync("return within 30 days");
    const b = embedder.embedSync("return within 30 days");
    expect(cosine(a, b)).toBeCloseTo(1, 6);
  });

  it("scores related text above unrelated text", () => {
    const query = embedder.embedSync("merit scholarship minimum GPA");
    const related = embedder.embedSync("The merit scholarship requires a cumulative GPA of 3.5");
    const unrelated = embedder.embedSync("Lithium batteries are classified as hazardous goods");

    expect(cosine(query, related)).toBeGreaterThan(cosine(query, unrelated));
  });

  it("tolerates morphological variation", () => {
    const a = embedder.embedSync("scholarship application");
    const b = embedder.embedSync("scholarships applications");
    expect(cosine(a, b)).toBeGreaterThan(0.6);
  });

  it("handles empty input without producing NaN", () => {
    const vector = embedder.embedSync("");
    expect([...vector].every((v) => Number.isFinite(v))).toBe(true);
  });

  it("round-trips through the SQLite BLOB representation", () => {
    const original = embedder.embedSync("round trip test");
    const buffer = Buffer.from(original.buffer, original.byteOffset, original.byteLength);
    const restored = bufferToVector(buffer, original.length);
    expect(cosine(original, restored)).toBeCloseTo(1, 6);
  });

  it("embeds batches consistently with single embeds", async () => {
    const texts = ["first text", "second text"];
    const batch = await embedder.embedBatch(texts);
    expect(cosine(batch[0]!, embedder.embedSync(texts[0]!))).toBeCloseTo(1, 6);
  });
});

// -----------------------------------------------------------------------------
// Hybrid retrieval end to end
// -----------------------------------------------------------------------------

describe("hybrid retrieval", () => {
  it("finds the governing clause and cites the correct page", async () => {
    const result = await retrieve(northfield.id, "What is the minimum GPA for the merit scholarship?");

    expect(result.chunks.length).toBeGreaterThan(0);
    const top = result.chunks[0]!;
    expect(top.filename).toBe("Scholarship_Rules.pdf");
    // Section 2 (merit scholarship) is page 2 of the generated PDF.
    expect(top.pageStart).toBe(2);
    expect(top.text).toMatch(/3\.5/);
  });

  it("uses both channels when embeddings are present", async () => {
    const result = await retrieve(northfield.id, "scholarship application deadline");

    expect(result.stats.denseChannelAvailable).toBe(true);
    expect(result.stats.lexicalHits).toBeGreaterThan(0);
    expect(result.stats.denseHits).toBeGreaterThan(0);
  });

  it("fuses several queries and reports how many ran", async () => {
    const result = await retrieve(northfield.id, "merit award", {
      extraQueries: ["merit scholarship GPA requirement", "academic performance award"],
    });
    expect(result.stats.queriesRun).toBe(3);
  });

  it("returns an empty result for a tenant with no documents", async () => {
    const empty = await seedSampleOrgless();
    const result = await retrieve(empty, "anything at all");

    expect(result.chunks).toEqual([]);
    expect(result.coverage).toBe(0);
    expect(result.stats.orgChunkCount).toBe(0);
  });

  it("normalises scores so the best hit is 1.0 and the rest are below it", async () => {
    const result = await retrieve(harborline.id, "free shipping threshold");
    expect(result.chunks[0]!.score).toBe(1);
    for (const chunk of result.chunks.slice(1)) {
      expect(chunk.score).toBeLessThanOrEqual(1);
    }
  });
});

describe("groundedness estimate", () => {
  /** Questions answerable from the organization's own documents. */
  const inDomain: Array<[OrganizationRow, string]> = [];
  const outOfDomain: Array<[OrganizationRow, string]> = [];

  beforeAll(() => {
    inDomain.push(
      [northfield, "When do scholarship applications close?"],
      [northfield, "What is the attendance requirement to sit a final exam?"],
      [northfield, "Can I hold more than one Northfield scholarship at the same time?"],
      [harborline, "What is the weight limit for Express delivery?"],
      [harborline, "Which items will Harborline never carry?"],
      [harborline, "How do I raise a damage claim for a shipment?"],
    );
    outOfDomain.push(
      [northfield, "What is the campus parking permit fee for staff vehicles?"],
      [northfield, "Who won the football match last night?"],
      // Cross-tenant: answerable from the OTHER organization's documents.
      [northfield, "What is the nightly accommodation cap for international business travel?"],
      [harborline, "What is Harborline's employee pension contribution rate?"],
      [harborline, "I have a 3.9 GPA and I'm in my second year. Am I eligible for the merit scholarship?"],
    );
  });

  it("scores in-domain questions above the gate threshold", async () => {
    for (const [org, question] of inDomain) {
      const result = await retrieve(org.id, question);
      expect(
        result.coverage,
        `"${question}" scored ${result.coverage}, below the ${config.retrieval.minEvidenceScore} threshold`,
      ).toBeGreaterThan(config.retrieval.minEvidenceScore);
    }
  }, 60_000);

  it("scores out-of-domain and cross-tenant questions below the gate threshold", async () => {
    for (const [org, question] of outOfDomain) {
      const result = await retrieve(org.id, question);
      expect(
        result.coverage,
        `"${question}" scored ${result.coverage}, above the ${config.retrieval.minEvidenceScore} threshold`,
      ).toBeLessThan(config.retrieval.minEvidenceScore);
    }
  }, 60_000);

  it("leaves a usable margin between the two populations", async () => {
    const ins: number[] = [];
    const outs: number[] = [];
    for (const [org, q] of inDomain) ins.push((await retrieve(org.id, q)).coverage);
    for (const [org, q] of outOfDomain) outs.push((await retrieve(org.id, q)).coverage);

    // The threshold should not be sitting on a knife edge.
    expect(Math.min(...ins) - Math.max(...outs)).toBeGreaterThan(0.05);
  }, 60_000);
});

/** Creates an organization with no documents, returning its id. */
async function seedSampleOrgless(): Promise<string> {
  const { createTestOrg } = await import("./helpers");
  const org = await createTestOrg("No Documents Org", `empty-${Date.now()}@example.com`);
  return org.id;
}

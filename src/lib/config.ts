/**
 * Central configuration. Every tunable lives here so the limits mandated by the
 * assignment are declared once and asserted in both the API layer and tests.
 */
import path from "node:path";

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function float(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return /^(1|true|yes|on)$/i.test(raw);
}

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), "data");

export const config = {
  dataDir,
  databasePath: process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : path.join(dataDir, "app.db"),
  uploadsDir: path.join(dataDir, "uploads"),

  /** Mandatory knowledge-base limits from the assignment brief. */
  limits: {
    maxDocumentsPerOrg: int("MAX_DOCUMENTS_PER_ORG", 10),
    maxPagesPerPdf: int("MAX_PAGES_PER_PDF", 20),
    maxPdfBytes: int("MAX_PDF_MB", 10) * 1024 * 1024,
    maxQuestionChars: int("MAX_QUESTION_CHARS", 1000),
  },

  chunking: {
    /** Target chunk size in characters (~250 tokens). */
    targetChars: int("CHUNK_TARGET_CHARS", 900),
    /** Overlap keeps a rule that straddles a boundary intact in one chunk. */
    overlapChars: int("CHUNK_OVERLAP_CHARS", 150),
    minChars: int("CHUNK_MIN_CHARS", 140),
  },

  retrieval: {
    /** Candidates pulled from each channel before fusion. */
    channelDepth: int("RETRIEVAL_CHANNEL_DEPTH", 24),
    /** Chunks handed to the answer generator. */
    topK: int("RETRIEVAL_TOP_K", 6),
    /** RRF constant; larger = flatter rank weighting. */
    rrfK: int("RETRIEVAL_RRF_K", 60),
    /** Weight of the lexical (BM25) channel in fusion. */
    lexicalWeight: float("RETRIEVAL_LEXICAL_WEIGHT", 1.0),
    /** Weight of the dense (embedding) channel in fusion. */
    denseWeight: float("RETRIEVAL_DENSE_WEIGHT", 1.0),
    /** BM25 saturation / length-normalisation parameters. */
    bm25k1: float("RETRIEVAL_BM25_K1", 1.4),
    bm25b: float("RETRIEVAL_BM25_B", 0.72),
    /**
     * Groundedness gate. If retrieval coverage falls below this, the assistant
     * says the knowledge base does not cover the question instead of generating
     * an answer.
     *
     * Calibrated against the bundled question set (sample-data/test-questions.json):
     * in-domain questions score 0.53-0.95, out-of-domain and cross-tenant
     * questions score 0.21-0.44. 0.48 sits in that gap. Raise it to make the
     * assistant more cautious, lower it to make it answer more often.
     */
    minEvidenceScore: float("RETRIEVAL_MIN_EVIDENCE", 0.48),
  },

  embeddings: {
    enabled: bool("EMBEDDINGS_ENABLED", true),
    /** Dimensionality of the local lexical-semantic projection. */
    dim: int("EMBEDDING_DIM", 384),
  },

  llm: {
    provider: (process.env.LLM_PROVIDER ?? "auto") as "auto" | "anthropic" | "mock",
    apiKey: process.env.ANTHROPIC_API_KEY ?? "",
    baseUrl: process.env.ANTHROPIC_BASE_URL || undefined,
    /** Understanding/decomposition pass — small, fast, structured output. */
    understandingModel: process.env.LLM_UNDERSTANDING_MODEL ?? "claude-haiku-4-5",
    /** Answer-generation pass — better prose, still cheap. */
    generationModel: process.env.LLM_GENERATION_MODEL ?? "claude-sonnet-4-5",
    /** Rule-extraction pass at ingest time. */
    extractionModel: process.env.LLM_EXTRACTION_MODEL ?? "claude-sonnet-4-5",
    maxRetries: int("LLM_MAX_RETRIES", 2),
    timeoutMs: int("LLM_TIMEOUT_MS", 45_000),
  },

  decisions: {
    /** Abstain from a Choice decision when the top-2 margin is this narrow. */
    choiceMinMargin: float("CHOICE_MIN_MARGIN", 0.06),
    /** Score bands, on a 0..100 scale. */
    scoreBands: { strong: 75, moderate: 50, weak: 25 },
  },

  security: {
    sessionTtlHours: int("SESSION_TTL_HOURS", 24 * 7),
    sessionCookieName: "akda_session",
    /** Signing secret for session cookies. Must be set in production. */
    sessionSecret: process.env.SESSION_SECRET ?? "dev-only-insecure-session-secret",
    /** Fixed-window rate limit on the public ask endpoint. */
    askRateLimit: { windowSeconds: int("ASK_RATE_WINDOW_SEC", 60), max: int("ASK_RATE_MAX", 30) },
  },

  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://localhost:3000",
} as const;

export type AppConfig = typeof config;

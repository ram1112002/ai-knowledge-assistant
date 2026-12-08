import { getDb } from "@/lib/db";
import { llmStatus } from "@/lib/llm";
import { config } from "@/lib/config";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

/** GET /api/health — liveness plus a readable view of the active configuration. */
export const GET = handler(async () => {
  const db = getDb();
  const orgs = db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM organizations`).get();
  const status = llmStatus();

  return ok({
    status: "ok",
    database: { connected: true, organizations: orgs?.n ?? 0 },
    llm: {
      provider: status.provider,
      live: status.live,
      note: status.live
        ? "Using a live language model for understanding and generation."
        : "No ANTHROPIC_API_KEY found — running the deterministic offline provider.",
    },
    limits: config.limits,
    retrieval: {
      topK: config.retrieval.topK,
      minEvidenceScore: config.retrieval.minEvidenceScore,
      denseChannel: config.embeddings.enabled,
    },
  });
});

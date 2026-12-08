import { requireOrg } from "@/lib/auth/session";
import { countChunks, listDocuments, listRules, recentQuestions, usageSummary } from "@/lib/db/repositories";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

/** GET /api/usage — dashboard counters for this organization only. */
export const GET = handler(async () => {
  const org = await requireOrg();

  return ok({
    summary: usageSummary(org.id),
    knowledgeBase: {
      documents: listDocuments(org.id).length,
      chunks: countChunks(org.id),
      rules: listRules(org.id).length,
    },
    recent: recentQuestions(org.id, 25).map((q) => ({
      id: q.id,
      question: q.question,
      questionType: q.question_type,
      outcome: q.outcome,
      confidence: q.confidence,
      decisionCount: q.decision_count,
      referenceCount: q.reference_count,
      latencyMs: q.latency_ms,
      createdAt: q.created_at,
    })),
  });
});

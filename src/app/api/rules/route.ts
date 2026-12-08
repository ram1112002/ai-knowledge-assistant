import { z } from "zod";
import { requireOrg } from "@/lib/auth/session";
import { insertRule, listDocuments, listRules } from "@/lib/db/repositories";
import { RuleDefinitionSchema } from "@/lib/decisions/rule-engine";
import { normaliseCategory } from "@/lib/ingest/service";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

/** GET /api/rules — the organization's System 1 decision rules. */
export const GET = handler(async () => {
  const org = await requireOrg();
  const rules = listRules(org.id);
  const names = new Map(listDocuments(org.id).map((d) => [d.id, d.filename]));

  return ok({
    rules: rules.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      decisionType: r.decision_type,
      definition: JSON.parse(r.definition),
      weight: r.weight,
      enabled: r.enabled === 1,
      sourceDocument: r.document_id ? (names.get(r.document_id) ?? null) : null,
      sourcePage: r.source_page,
      sourceQuote: r.source_quote,
      createdAt: r.created_at,
    })),
    categories: [...new Set(rules.map((r) => r.category))].sort(),
  });
});

const CreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(1).max(64),
  decisionType: z.enum(["boolean", "score", "choice"]),
  definition: RuleDefinitionSchema,
  weight: z.number().min(0).max(10).default(1),
  documentId: z.string().nullable().default(null),
  sourcePage: z.number().int().positive().nullable().default(null),
  sourceQuote: z.string().max(400).default(""),
});

/** POST /api/rules — add a rule by hand. */
export const POST = handler(async (request: Request) => {
  const org = await requireOrg();
  const body = CreateSchema.parse(await request.json());

  // A rule may only be attached to a document this organization owns.
  const ownDocuments = new Set(listDocuments(org.id).map((d) => d.id));
  const documentId = body.documentId && ownDocuments.has(body.documentId) ? body.documentId : null;

  const rule = insertRule(org.id, {
    documentId,
    name: body.name,
    category: normaliseCategory(body.category),
    decisionType: body.decisionType,
    definition: body.definition,
    weight: body.weight,
    sourcePage: body.sourcePage,
    sourceQuote: body.sourceQuote,
  });

  return ok({ rule: { id: rule.id, name: rule.name, category: rule.category } }, 201);
});

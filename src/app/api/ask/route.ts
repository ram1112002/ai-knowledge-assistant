/**
 * POST /api/ask — the public assistant endpoint.
 *
 * This is the only route a visitor's browser calls, and the only one reachable
 * without a dashboard session. Its security contract:
 *
 *   1. The assistant token is validated SERVER-SIDE against the organizations
 *      table. An unknown or malformed token is rejected with 401 and no hint
 *      about which organizations exist.
 *   2. The organization is resolved FROM THE TOKEN ALONE. The request body
 *      cannot name an organization, so a visitor cannot ask one tenant's
 *      assistant to read another tenant's documents.
 *   3. Every downstream read is scoped to that resolved org id.
 *   4. An assistant token grants nothing else: it cannot create a session,
 *      list documents, or reach any /api/* route other than this one.
 *   5. The internal decision trace is returned only when the caller is the
 *      organization's own signed-in dashboard, never to an anonymous visitor.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { config } from "@/lib/config";
import { getCurrentOrg } from "@/lib/auth/session";
import { checkRateLimit, findOrganizationByAssistantToken } from "@/lib/db/repositories";
import { ask } from "@/lib/pipeline/ask";
import { AppError } from "@/lib/util/errors";
import { fail, ok, withCors } from "@/lib/util/api";

export const runtime = "nodejs";
export const maxDuration = 60;

const BodySchema = z.object({
  token: z.string().trim().min(1, "An assistant token is required."),
  question: z.string().max(4000).default(""),
  history: z
    .array(
      z.object({
        role: z.enum(["visitor", "assistant"]),
        content: z.string().max(4000),
      }),
    )
    .max(10)
    .default([]),
  /** Dashboard preview sets this to request the decision trace. */
  includeTrace: z.boolean().default(false),
});

/** CORS preflight for cross-origin embeds. */
export async function OPTIONS(request: Request) {
  return withCors(new NextResponse(null, { status: 204 }), request.headers.get("origin"));
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");

  try {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      throw AppError.validation("The request body must be JSON.");
    }

    const body = BodySchema.parse(raw);

    // ---- 1. token validation --------------------------------------------
    const org = findOrganizationByAssistantToken(body.token);
    if (!org) {
      throw new AppError(
        "INVALID_TOKEN",
        "This assistant link is not valid. It may have been regenerated — ask the site owner for an updated embed code.",
        401,
      );
    }

    // ---- 2. embed origin allowlist (optional, per tenant) ----------------
    if (org.allowed_origins.trim() && origin) {
      const allowed = org.allowed_origins
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      let host = "";
      try {
        host = new URL(origin).host.toLowerCase();
      } catch {
        host = "";
      }
      const permitted = allowed.some((entry) => host === entry || host.endsWith(`.${entry}`));
      if (!permitted) {
        throw AppError.forbidden(
          "This assistant is not permitted to run on this website. Contact the site owner.",
        );
      }
    }

    // ---- 3. rate limiting -------------------------------------------------
    const limit = checkRateLimit(`ask:${org.id}`);
    if (!limit.allowed) {
      throw AppError.rateLimited(
        `This assistant is limited to ${config.security.askRateLimit.max} questions per ` +
          `${config.security.askRateLimit.windowSeconds} seconds. Please wait a moment.`,
      );
    }

    // ---- 4. empty question ------------------------------------------------
    if (!body.question.trim()) {
      throw new AppError("EMPTY_QUESTION", "Please type a question first.", 400);
    }

    // ---- 5. run the pipeline ----------------------------------------------
    const result = await ask(org, body.question, { history: body.history });

    // ---- 6. trace is dashboard-only ---------------------------------------
    // The trace exposes rule names, document structure and internal scores, so
    // it is only ever returned to the organization that owns the assistant.
    const viewer = await getCurrentOrg();
    const traceAllowed = body.includeTrace && viewer?.id === org.id;

    const response = ok({
      answer: result.answer,
      outcome: result.outcome,
      confidence: result.confidence,
      references: result.references.map((r) => ({
        filename: r.filename,
        page: r.page,
        heading: r.heading,
        snippet: r.snippet,
        label: `${r.filename} — ${r.page}`,
      })),
      followUp: result.followUp,
      ...(traceAllowed ? { trace: result.trace } : {}),
    });

    return withCors(response, origin);
  } catch (e) {
    return withCors(fail(e), origin);
  }
}

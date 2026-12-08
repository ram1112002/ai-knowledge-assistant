import { requireOrg } from "@/lib/auth/session";
import { findDocument } from "@/lib/db/repositories";
import { removeDocument } from "@/lib/ingest/service";
import { AppError } from "@/lib/util/errors";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * DELETE /api/documents/:id
 *
 * The lookup is scoped to the signed-in organization, so a document id
 * belonging to another tenant resolves as 404 rather than being deleted.
 */
export const DELETE = handler(async (_request: Request, { params }: Params) => {
  const org = await requireOrg();
  const { id } = await params;

  if (!findDocument(org.id, id)) {
    throw AppError.notFound("That document is not in your knowledge base.");
  }

  const removed = await removeDocument(org.id, id);
  return ok({ deleted: { id: removed.id, filename: removed.filename } });
});

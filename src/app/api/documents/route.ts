import { config } from "@/lib/config";
import { requireOrg } from "@/lib/auth/session";
import { countDocuments, listDocuments } from "@/lib/db/repositories";
import { ingestPdf } from "@/lib/ingest/service";
import { AppError } from "@/lib/util/errors";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";
// Ingestion parses a PDF and may make one LLM call for rule extraction.
export const maxDuration = 120;

/** GET /api/documents — this organization's knowledge base. */
export const GET = handler(async () => {
  const org = await requireOrg();
  const documents = listDocuments(org.id);

  return ok({
    documents: documents.map((d) => ({
      id: d.id,
      filename: d.filename,
      byteSize: d.byte_size,
      pageCount: d.page_count,
      chunkCount: d.chunk_count,
      charCount: d.char_count,
      status: d.status,
      errorMessage: d.error_message,
      createdAt: d.created_at,
    })),
    limits: {
      maxDocuments: config.limits.maxDocumentsPerOrg,
      maxPages: config.limits.maxPagesPerPdf,
      maxBytes: config.limits.maxPdfBytes,
      used: documents.length,
      remaining: Math.max(0, config.limits.maxDocumentsPerOrg - documents.length),
    },
  });
});

/** POST /api/documents — upload a PDF (multipart/form-data, field "file"). */
export const POST = handler(async (request: Request) => {
  const org = await requireOrg();

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("multipart/form-data")) {
    throw AppError.validation("Upload the PDF as multipart/form-data with a 'file' field.");
  }

  if (countDocuments(org.id) >= config.limits.maxDocumentsPerOrg) {
    throw new AppError(
      "DOCUMENT_LIMIT_REACHED",
      `Your knowledge base already holds the maximum of ${config.limits.maxDocumentsPerOrg} documents. ` +
        "Delete one before uploading another.",
      409,
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw AppError.validation("The upload could not be read. Please try again.");
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    throw AppError.validation("No file was attached. Choose a PDF and try again.");
  }

  // Reject on the declared size before buffering the whole body in memory.
  if (file.size > config.limits.maxPdfBytes) {
    const limitMb = Math.round(config.limits.maxPdfBytes / (1024 * 1024));
    throw new AppError(
      "PDF_TOO_LARGE",
      `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. The limit is ${limitMb} MB per PDF.`,
      413,
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await ingestPdf(org.id, org.name, { filename: file.name, bytes });

  return ok(
    {
      document: {
        id: result.document.id,
        filename: result.document.filename,
        pageCount: result.pageCount,
        chunkCount: result.chunkCount,
        status: "ready",
      },
      rulesExtracted: result.ruleCount,
      warnings: result.warnings,
    },
    201,
  );
});

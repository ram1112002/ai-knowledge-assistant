/**
 * Document ingestion service.
 *
 * Upload -> validate -> store -> extract text -> chunk -> embed -> index
 *        -> extract decision rules (one LLM pass, offline) -> ready
 *
 * Validation happens strictly before any expensive work, and in the order that
 * fails cheapest first: size (free), magic bytes (free), page count (one parse),
 * then full extraction.
 *
 * Rule extraction is the only place an LLM touches a document, and it runs once
 * at upload time rather than per question. The output is typed JSON evaluated
 * later by the deterministic rule engine, which is what keeps the question-time
 * decision path free of model calls.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "@/lib/config";
import {
  countDocuments,
  createDocument,
  deleteDocument,
  deleteRulesForDocument,
  findDocumentBySha,
  insertChunks,
  insertRule,
  markDocumentFailed,
  markDocumentReady,
} from "@/lib/db/repositories";
import type { DocumentRow } from "@/lib/db/types";
import { chunkPages } from "@/lib/ingest/chunker";
import { extractPdf, looksLikePdf, readPdfPageCount } from "@/lib/ingest/pdf";
import { getEmbeddingProvider } from "@/lib/retrieval/embeddings";
import { invalidateIndex } from "@/lib/retrieval/retriever";
import { getLlm } from "@/lib/llm";
import { ExtractedRuleSchema } from "@/lib/llm/types";
import { AppError } from "@/lib/util/errors";
import { sha256 } from "@/lib/util/ids";

export interface IngestResult {
  document: DocumentRow;
  chunkCount: number;
  ruleCount: number;
  pageCount: number;
  warnings: string[];
}

/** Rejects a filename that could escape the uploads directory. */
function safeFilename(raw: string): string {
  const base = path.basename(raw).replace(/[\u0000-\u001f]/g, "").trim();
  const cleaned = base.replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === "..") return "document.pdf";
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}

export async function ingestPdf(
  orgId: string,
  orgName: string,
  input: { filename: string; bytes: Uint8Array },
  options: { extractRules?: boolean } = {},
): Promise<IngestResult> {
  const warnings: string[] = [];
  const filename = safeFilename(input.filename);
  const bytes = input.bytes;

  // ---- validation (cheapest checks first) ---------------------------------
  if (bytes.byteLength === 0) {
    throw new AppError("INVALID_PDF", "That file is empty.", 400);
  }

  if (bytes.byteLength > config.limits.maxPdfBytes) {
    const limitMb = Math.round(config.limits.maxPdfBytes / (1024 * 1024));
    const actualMb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    throw new AppError(
      "PDF_TOO_LARGE",
      `"${filename}" is ${actualMb} MB. The limit is ${limitMb} MB per PDF.`,
      413,
    );
  }

  if (!looksLikePdf(bytes)) {
    throw new AppError(
      "INVALID_PDF",
      `"${filename}" does not look like a PDF file. Only PDF documents can be uploaded.`,
      400,
    );
  }

  const existingCount = countDocuments(orgId);
  if (existingCount >= config.limits.maxDocumentsPerOrg) {
    throw new AppError(
      "DOCUMENT_LIMIT_REACHED",
      `Your knowledge base already holds the maximum of ${config.limits.maxDocumentsPerOrg} documents. ` +
        "Delete one before uploading another.",
      409,
    );
  }

  const digest = sha256(Buffer.from(bytes));
  const duplicate = findDocumentBySha(orgId, digest);
  if (duplicate) {
    throw new AppError(
      "DUPLICATE_DOCUMENT",
      `That exact file is already in your knowledge base as "${duplicate.filename}".`,
      409,
    );
  }

  // Page count needs one parse pass; do it before extracting all the text.
  const pageCount = await readPdfPageCount(bytes);
  if (pageCount > config.limits.maxPagesPerPdf) {
    throw new AppError(
      "PDF_TOO_MANY_PAGES",
      `"${filename}" has ${pageCount} pages. The limit is ${config.limits.maxPagesPerPdf} pages per PDF.`,
      413,
    );
  }

  // ---- persist the file ----------------------------------------------------
  // Files are stored under a per-tenant directory, so a path traversal bug
  // cannot reach another organization's documents.
  const orgDir = path.join(config.uploadsDir, orgId);
  await fs.mkdir(orgDir, { recursive: true });
  const storedPath = path.join(orgDir, `${digest.slice(0, 16)}.pdf`);
  await fs.writeFile(storedPath, bytes);

  const document = createDocument(orgId, {
    filename,
    storedPath,
    byteSize: bytes.byteLength,
    pageCount,
    sha256: digest,
  });

  // ---- process ------------------------------------------------------------
  try {
    const extraction = await extractPdf(bytes);
    const chunks = chunkPages(extraction.pages);

    if (chunks.length === 0) {
      throw new AppError(
        "PROCESSING_FAILED",
        `No usable text could be extracted from "${filename}".`,
        422,
      );
    }

    // Embed every chunk for the dense retrieval channel.
    const embedder = getEmbeddingProvider();
    let embeddings: Array<Float32Array | null>;
    try {
      embeddings = config.embeddings.enabled
        ? await embedder.embedBatch(chunks.map((c) => c.text))
        : chunks.map(() => null);
    } catch (e) {
      // Retrieval still works lexically without vectors — degrade, don't fail.
      embeddings = chunks.map(() => null);
      warnings.push(
        `Embeddings could not be generated (${
          e instanceof Error ? e.message : String(e)
        }); retrieval will use the lexical channel only.`,
      );
    }

    insertChunks(
      orgId,
      chunks.map((chunk, i) => ({
        documentId: document.id,
        chunkIndex: chunk.chunkIndex,
        pageStart: chunk.pageStart,
        pageEnd: chunk.pageEnd,
        heading: chunk.heading,
        text: chunk.text,
        tokenCount: chunk.tokenCount,
        embedding: embeddings[i] ?? null,
      })),
    );

    // ---- decision rule extraction (one LLM pass, offline) -----------------
    let ruleCount = 0;
    if (options.extractRules !== false) {
      try {
        ruleCount = await extractAndStoreRules(orgId, orgName, document, extraction.pages);
      } catch (e) {
        warnings.push(
          `Decision rules could not be extracted from "${filename}" (${
            e instanceof Error ? e.message : String(e)
          }). The document is still searchable; you can add rules manually from the Decision Rules page.`,
        );
      }
    }

    markDocumentReady(orgId, document.id, {
      chunkCount: chunks.length,
      charCount: extraction.totalChars,
    });
    invalidateIndex(orgId);

    const ready = { ...document, status: "ready" as const, chunk_count: chunks.length };
    return { document: ready, chunkCount: chunks.length, ruleCount, pageCount, warnings };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    markDocumentFailed(orgId, document.id, message);
    // Do not leave a half-ingested document behind.
    await removeDocumentFile(storedPath);
    deleteDocument(orgId, document.id);
    invalidateIndex(orgId);

    if (e instanceof AppError) throw e;
    throw new AppError(
      "PROCESSING_FAILED",
      `"${filename}" could not be processed: ${message}`,
      422,
    );
  }
}

/** Runs the extraction pass and persists the validated rules. */
async function extractAndStoreRules(
  orgId: string,
  orgName: string,
  document: DocumentRow,
  pages: Array<{ pageNumber: number; text: string }>,
): Promise<number> {
  const llm = getLlm();

  // Send only pages with substantive text, capped so a 20-page policy document
  // fits comfortably in one call.
  const passages = pages
    .filter((p) => p.text.trim().length > 80)
    .map((p) => ({ page: p.pageNumber, heading: "", text: p.text.slice(0, 6000) }));

  if (passages.length === 0) return 0;

  const extracted = await llm.extractRules({
    orgName,
    filename: document.filename,
    passages,
  });

  let stored = 0;
  for (const candidate of extracted) {
    const parsed = ExtractedRuleSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const rule = parsed.data;

    // Guard against a model proposing a page number outside the document.
    const sourcePage =
      rule.sourcePage && rule.sourcePage >= 1 && rule.sourcePage <= document.page_count
        ? rule.sourcePage
        : null;

    insertRule(orgId, {
      documentId: document.id,
      name: rule.name,
      category: normaliseCategory(rule.category),
      decisionType: rule.decisionType,
      definition: {
        combinator: rule.combinator,
        ...(rule.threshold !== undefined ? { threshold: rule.threshold } : {}),
        conditions: rule.conditions,
      },
      weight: rule.weight,
      sourcePage,
      sourceQuote: rule.sourceQuote,
    });
    stored += 1;
  }

  return stored;
}

export function normaliseCategory(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64) || "general"
  );
}

async function removeDocumentFile(storedPath: string): Promise<void> {
  try {
    await fs.unlink(storedPath);
  } catch {
    // Already gone, or never written.
  }
}

/** Deletes a document, its chunks (cascade), its rules and its stored file. */
export async function removeDocument(orgId: string, documentId: string): Promise<DocumentRow> {
  deleteRulesForDocument(orgId, documentId);
  const removed = deleteDocument(orgId, documentId);
  if (!removed) throw AppError.notFound("That document is not in your knowledge base.");
  await removeDocumentFile(removed.stored_path);
  invalidateIndex(orgId);
  return removed;
}

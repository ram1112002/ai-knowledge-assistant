/**
 * INGESTION: the mandated limits and every documented error path.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { config } from "@/lib/config";
import { countDocuments, listDocuments, listRules } from "@/lib/db/repositories";
import { ingestPdf, normaliseCategory, removeDocument } from "@/lib/ingest/service";
import { chunkPages } from "@/lib/ingest/chunker";
import { extractPdf, looksLikePdf, readPdfPageCount } from "@/lib/ingest/pdf";
import { isAppError } from "@/lib/util/errors";
import type { OrganizationRow } from "@/lib/db/types";
import { createTestOrg, makeMinimalPdf, readSamplePdf, resetDatabase, teardown } from "./helpers";

let org: OrganizationRow;

beforeEach(async () => {
  resetDatabase();
  org = await createTestOrg("Limits Test Org", `limits-${Date.now()}@example.com`);
});

afterAll(() => teardown());

async function expectAppError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).not.toBeNull();
  expect(isAppError(error)).toBe(true);
  expect((error as { code: string }).code).toBe(code);
  return error as { code: string; message: string; status: number };
}

describe("PDF validation", () => {
  it("accepts a valid PDF and indexes it", async () => {
    const result = await ingestPdf(
      org.id,
      org.name,
      { filename: "Scholarship_Rules.pdf", bytes: readSamplePdf("northfield", "Scholarship_Rules.pdf") },
      { extractRules: false },
    );

    expect(result.document.status).toBe("ready");
    expect(result.pageCount).toBe(7);
    expect(result.chunkCount).toBeGreaterThan(3);
    expect(countDocuments(org.id)).toBe(1);
  });

  it("rejects a non-PDF file", async () => {
    const error = await expectAppError(
      ingestPdf(
        org.id,
        org.name,
        { filename: "notes.txt", bytes: new Uint8Array(Buffer.from("just some plain text here")) },
        { extractRules: false },
      ),
      "INVALID_PDF",
    );
    expect(error.message).toMatch(/does not look like a PDF/);
  });

  it("rejects an empty file", async () => {
    await expectAppError(
      ingestPdf(org.id, org.name, { filename: "empty.pdf", bytes: new Uint8Array(0) }, { extractRules: false }),
      "INVALID_PDF",
    );
  });

  it("rejects a file above the size limit", async () => {
    // A valid PDF header followed by padding past the limit.
    const oversize = new Uint8Array(config.limits.maxPdfBytes + 1024);
    oversize.set(Buffer.from("%PDF-1.4\n"), 0);

    const error = await expectAppError(
      ingestPdf(org.id, org.name, { filename: "huge.pdf", bytes: oversize }, { extractRules: false }),
      "PDF_TOO_LARGE",
    );
    expect(error.status).toBe(413);
    expect(error.message).toMatch(/limit is 10 MB/);
  });

  it("rejects a PDF above the page limit", async () => {
    const tooMany = makeMinimalPdf(config.limits.maxPagesPerPdf + 1);
    const error = await expectAppError(
      ingestPdf(org.id, org.name, { filename: "long.pdf", bytes: tooMany }, { extractRules: false }),
      "PDF_TOO_MANY_PAGES",
    );
    expect(error.message).toMatch(/21 pages/);
    expect(error.message).toMatch(/limit is 20 pages/);
  });

  it("accepts a PDF exactly at the page limit", async () => {
    const atLimit = makeMinimalPdf(config.limits.maxPagesPerPdf);
    const result = await ingestPdf(
      org.id,
      org.name,
      { filename: "exactly-twenty.pdf", bytes: atLimit },
      { extractRules: false },
    );
    expect(result.pageCount).toBe(20);
  });

  it("rejects a corrupt PDF", async () => {
    const corrupt = new Uint8Array(Buffer.from("%PDF-1.4\nthis is not actually a pdf body at all"));
    await expectAppError(
      ingestPdf(org.id, org.name, { filename: "corrupt.pdf", bytes: corrupt }, { extractRules: false }),
      "INVALID_PDF",
    );
  });

  it("rejects the same file twice within one organization", async () => {
    const bytes = readSamplePdf("northfield", "Academic_Policies.pdf");
    await ingestPdf(org.id, org.name, { filename: "Academic_Policies.pdf", bytes }, { extractRules: false });

    const error = await expectAppError(
      ingestPdf(org.id, org.name, { filename: "Renamed.pdf", bytes }, { extractRules: false }),
      "DUPLICATE_DOCUMENT",
    );
    expect(error.message).toMatch(/already in your knowledge base/);
  });

  it("enforces the document count limit", async () => {
    for (let i = 0; i < config.limits.maxDocumentsPerOrg; i += 1) {
      // Distinct page counts give distinct hashes, so these are not duplicates.
      await ingestPdf(
        org.id,
        org.name,
        { filename: `doc-${i}.pdf`, bytes: makeMinimalPdf(i + 1) },
        { extractRules: false },
      );
    }
    expect(countDocuments(org.id)).toBe(config.limits.maxDocumentsPerOrg);

    const error = await expectAppError(
      ingestPdf(
        org.id,
        org.name,
        { filename: "one-too-many.pdf", bytes: makeMinimalPdf(15) },
        { extractRules: false },
      ),
      "DOCUMENT_LIMIT_REACHED",
    );
    expect(error.message).toMatch(/maximum of 10 documents/);
  }, 120_000);

  it("leaves no partial document behind when processing fails", async () => {
    const corrupt = new Uint8Array(Buffer.from("%PDF-1.4\nbroken"));
    await ingestPdf(org.id, org.name, { filename: "bad.pdf", bytes: corrupt }, { extractRules: false }).catch(
      () => null,
    );
    expect(countDocuments(org.id)).toBe(0);
  });

  it("sanitises a filename that attempts path traversal", async () => {
    const result = await ingestPdf(
      org.id,
      org.name,
      { filename: "../../../etc/passwd.pdf", bytes: makeMinimalPdf(2) },
      { extractRules: false },
    );
    expect(result.document.filename).toBe("passwd.pdf");
    expect(result.document.stored_path).not.toContain("..");
  });
});

describe("magic byte detection", () => {
  it("recognises a PDF header", () => {
    expect(looksLikePdf(new Uint8Array(Buffer.from("%PDF-1.7\n...")))).toBe(true);
  });
  it("rejects other content", () => {
    expect(looksLikePdf(new Uint8Array(Buffer.from("PK\x03\x04")))).toBe(false);
    expect(looksLikePdf(new Uint8Array(Buffer.from("<html>")))).toBe(false);
  });
});

describe("PDF text extraction", () => {
  it("reads the page count without extracting text", async () => {
    expect(await readPdfPageCount(readSamplePdf("harborline", "Shipping_Policy.pdf"))).toBe(5);
  });

  it("extracts text page by page, preserving page numbers", async () => {
    const extraction = await extractPdf(readSamplePdf("harborline", "Shipping_Policy.pdf"));

    expect(extraction.pageCount).toBe(5);
    expect(extraction.pages).toHaveLength(5);
    expect(extraction.pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5]);

    // Page 3 is the restricted-goods section.
    const page3 = extraction.pages.find((p) => p.pageNumber === 3)!;
    expect(page3.text).toMatch(/explosives/i);
    expect(page3.text).toMatch(/hazardous/i);

    // That content must NOT appear on page 1.
    expect(extraction.pages[0]!.text).not.toMatch(/explosives/i);
  });

  it("can be called twice on the same bytes", async () => {
    // pdf.js detaches the buffer it is given; the extractor must copy.
    const bytes = readSamplePdf("northfield", "Academic_Policies.pdf");
    expect(await readPdfPageCount(bytes)).toBe(6);
    const extraction = await extractPdf(bytes);
    expect(extraction.pageCount).toBe(6);
  });
});

describe("chunker", () => {
  it("keeps a chunk within a single section and records its page range", async () => {
    const extraction = await extractPdf(readSamplePdf("harborline", "Returns_And_Claims.pdf"));
    const chunks = chunkPages(extraction.pages);

    expect(chunks.length).toBeGreaterThan(3);

    for (const chunk of chunks) {
      expect(chunk.pageStart).toBeGreaterThanOrEqual(1);
      expect(chunk.pageEnd).toBeGreaterThanOrEqual(chunk.pageStart);
      expect(chunk.pageEnd).toBeLessThanOrEqual(extraction.pageCount);
      expect(chunk.text.trim().length).toBeGreaterThan(20);
    }

    // The return-eligibility conditions must stay together in one chunk.
    const eligibility = chunks.find((c) => /RETURN ELIGIBILITY/i.test(c.heading));
    expect(eligibility).toBeDefined();
    expect(eligibility!.text).toMatch(/within 30 days/i);
    expect(eligibility!.text).toMatch(/original packaging/i);

    // Non-returnable items are a DIFFERENT section and must not be merged in.
    expect(eligibility!.text).not.toMatch(/perishable goods/i);
  });

  it("attaches the section heading to every chunk from that section", async () => {
    const extraction = await extractPdf(readSamplePdf("northfield", "Scholarship_Rules.pdf"));
    const chunks = chunkPages(extraction.pages);

    const headed = chunks.filter((c) => c.heading.length > 0);
    expect(headed.length).toBeGreaterThan(chunks.length / 2);

    const merit = chunks.find((c) => /MERIT SCHOLARSHIP/i.test(c.heading));
    expect(merit).toBeDefined();
    expect(merit!.text).toMatch(/3\.5/);
    expect(merit!.pageStart).toBe(2);
  });

  it("strips the repeated running header from the body text", async () => {
    const extraction = await extractPdf(readSamplePdf("northfield", "Scholarship_Rules.pdf"));
    const chunks = chunkPages(extraction.pages);

    // The document title repeats on every page after the first. It should not
    // appear inside the chunk bodies, where it would match every query.
    const withTitle = chunks.filter((c) =>
      c.text.includes("Northfield University — Scholarship Rules 2026"),
    );
    expect(withTitle.length).toBeLessThanOrEqual(1);
  });

  it("returns nothing for empty input", () => {
    expect(chunkPages([])).toEqual([]);
    expect(chunkPages([{ pageNumber: 1, text: "" }])).toEqual([]);
  });

  it("indexes chunks contiguously from zero", async () => {
    const extraction = await extractPdf(readSamplePdf("harborline", "Employee_Travel_Policy.pdf"));
    const chunks = chunkPages(extraction.pages);
    expect(chunks.map((c) => c.chunkIndex)).toEqual(chunks.map((_, i) => i));
  });
});

describe("deletion", () => {
  it("removes the document, its chunks and its rules", async () => {
    const result = await ingestPdf(
      org.id,
      org.name,
      { filename: "Scholarship_Rules.pdf", bytes: readSamplePdf("northfield", "Scholarship_Rules.pdf") },
      { extractRules: false },
    );

    expect(listDocuments(org.id)).toHaveLength(1);
    await removeDocument(org.id, result.document.id);

    expect(listDocuments(org.id)).toHaveLength(0);
    expect(listRules(org.id)).toHaveLength(0);
  });

  it("reports NOT_FOUND for an unknown document", async () => {
    await expectAppError(removeDocument(org.id, "doc_does_not_exist"), "NOT_FOUND");
  });
});

describe("category normalisation", () => {
  it("produces stable snake_case keys", () => {
    expect(normaliseCategory("Merit Scholarship")).toBe("merit_scholarship");
    expect(normaliseCategory("  Return/Eligibility!  ")).toBe("return_eligibility");
    expect(normaliseCategory("merit_scholarship")).toBe("merit_scholarship");
    expect(normaliseCategory("!!!")).toBe("general");
    expect(normaliseCategory("")).toBe("general");
  });
});

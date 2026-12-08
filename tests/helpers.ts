import fs from "node:fs";
import path from "node:path";
import { closeDb, getDb } from "@/lib/db";
import { createOrganization, insertRule, listDocuments } from "@/lib/db/repositories";
import { hashPassword } from "@/lib/auth/password";
import { ingestPdf } from "@/lib/ingest/service";
import { clearAllIndexes } from "@/lib/retrieval/retriever";
import type { OrganizationRow } from "@/lib/db/types";
import { SAMPLE_ORGANIZATIONS } from "../sample-data/documents";
import { SEED_RULES } from "../sample-data/rules";

const PDF_DIR = path.resolve(process.cwd(), "sample-data", "pdfs");

/** Wipes every table so each test file starts from a known state. */
export function resetDatabase(): void {
  const db = getDb();
  db.exec(`
    PRAGMA foreign_keys = OFF;
    DELETE FROM question_logs;
    DELETE FROM decision_rules;
    DELETE FROM chunks;
    DELETE FROM documents;
    DELETE FROM sessions;
    DELETE FROM organizations;
    DELETE FROM rate_limits;
    PRAGMA foreign_keys = ON;
  `);
  clearAllIndexes();
}

export function teardown(): void {
  closeDb();
}

export async function createTestOrg(name: string, email: string): Promise<OrganizationRow> {
  return createOrganization({
    name,
    email,
    passwordHash: await hashPassword("test-password-12345"),
  });
}

/**
 * Seeds one of the two sample organizations with its real PDFs and curated
 * rules. Used by the retrieval, pipeline and isolation suites so they exercise
 * the same content a reviewer sees in the app.
 */
export async function seedSampleOrg(key: "northfield" | "harborline"): Promise<OrganizationRow> {
  const sample = SAMPLE_ORGANIZATIONS.find((o) => o.key === key);
  if (!sample) throw new Error(`unknown sample organization: ${key}`);

  const org = await createTestOrg(sample.name, sample.email);

  for (const document of sample.documents) {
    const bytes = fs.readFileSync(path.join(PDF_DIR, key, document.filename));
    await ingestPdf(
      org.id,
      org.name,
      { filename: document.filename, bytes: new Uint8Array(bytes) },
      { extractRules: false },
    );
  }

  const documentIds = new Map(listDocuments(org.id).map((d) => [d.filename, d.id]));
  for (const rule of SEED_RULES[key] ?? []) {
    const documentId = documentIds.get(rule.documentFilename);
    if (!documentId) continue;
    insertRule(org.id, {
      documentId,
      name: rule.name,
      category: rule.category,
      decisionType: rule.decisionType,
      definition: {
        combinator: rule.combinator,
        ...(rule.threshold !== undefined ? { threshold: rule.threshold } : {}),
        conditions: rule.conditions,
      },
      weight: rule.weight ?? 1,
      sourcePage: rule.sourcePage,
      sourceQuote: rule.sourceQuote,
    });
  }

  return org;
}

/** Reads a sample PDF's bytes. */
export function readSamplePdf(key: string, filename: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(PDF_DIR, key, filename)));
}

/** Builds a syntactically valid but tiny PDF with the given page count. */
export function makeMinimalPdf(pages: number): Uint8Array {
  // Hand-assembled so tests do not depend on pdf-lib at runtime.
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ");

  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);

  for (let i = 0; i < pages; i += 1) {
    const contentId = 4 + i * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${3 + pages * 2} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const text = `BT /F1 12 Tf 72 720 Td (Page ${i + 1} of this generated test document with enough readable text to pass extraction.) Tj ET`;
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

/**
 * Generates the sample PDFs from the text in sample-data/documents.ts.
 *
 * The PDFs are produced rather than committed as binaries so the repository
 * stays reviewable: the source of truth is plain text that a reader can diff,
 * and `npm run seed:pdfs` rebuilds the files deterministically.
 *
 * Every generated document stays within the mandated limits (<= 20 pages,
 * <= 10 MB).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { SAMPLE_ORGANIZATIONS, type SampleDocument } from "../sample-data/documents";

const OUT_DIR = path.resolve(process.cwd(), "sample-data", "pdfs");

const PAGE_WIDTH = 595.28; // A4
const PAGE_HEIGHT = 841.89;
const MARGIN = 64;
const BODY_SIZE = 10.5;
const LINE_HEIGHT = 15.5;

/** Greedy word wrap against the font's real glyph widths. */
function wrap(
  text: string,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  size: number,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function buildPdf(document: SampleDocument, orgName: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(document.title);
  pdf.setAuthor(orgName);
  pdf.setSubject("Sample policy document for the AI Knowledge & Decision Assistant");
  pdf.setCreator("generate-sample-pdfs.ts");
  // A fixed creation date keeps regenerated PDFs byte-stable.
  pdf.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  pdf.setModificationDate(new Date("2026-01-01T00:00:00Z"));

  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);

  const contentWidth = PAGE_WIDTH - MARGIN * 2;

  document.pages.forEach((spec, pageIndex) => {
    const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let y = PAGE_HEIGHT - MARGIN;

    // Running header on every page after the first.
    if (pageIndex === 0) {
      page.drawText(document.title, {
        x: MARGIN, y, size: 15, font: bold, color: rgb(0.1, 0.12, 0.18),
      });
      y -= 26;
      page.drawLine({
        start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y },
        thickness: 0.8, color: rgb(0.78, 0.8, 0.85),
      });
      y -= 26;
    } else {
      page.drawText(document.title, {
        x: MARGIN, y, size: 8, font: italic, color: rgb(0.55, 0.58, 0.64),
      });
      y -= 22;
    }

    // Section heading.
    page.drawText(spec.heading, {
      x: MARGIN, y, size: 11.5, font: bold, color: rgb(0.12, 0.15, 0.22),
    });
    y -= 22;

    // Body paragraphs, with bullets and numbered steps indented.
    for (const paragraph of spec.body) {
      const isBullet = /^[-•]\s/.test(paragraph);
      const isNumbered = /^\d+\.\s/.test(paragraph);
      const indent = isBullet || isNumbered ? 16 : 0;
      const marker = isBullet ? "•" : "";
      const textBody = isBullet ? paragraph.replace(/^[-•]\s*/, "") : paragraph;

      const lines = wrap(textBody, body, BODY_SIZE, contentWidth - indent);

      if (marker) {
        page.drawText(marker, {
          x: MARGIN + 4, y, size: BODY_SIZE, font: body, color: rgb(0.2, 0.22, 0.28),
        });
      }

      for (const [i, line] of lines.entries()) {
        page.drawText(line, {
          x: MARGIN + indent,
          y,
          size: BODY_SIZE,
          font: body,
          color: rgb(0.16, 0.18, 0.24),
        });
        y -= LINE_HEIGHT;
        if (i === lines.length - 1) y -= 5; // paragraph spacing
      }
    }

    // Page footer.
    page.drawText(`Page ${pageIndex + 1} of ${document.pages.length}`, {
      x: MARGIN,
      y: MARGIN - 24,
      size: 8,
      font: italic,
      color: rgb(0.55, 0.58, 0.64),
    });
  });

  return pdf.save();
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  let total = 0;

  for (const org of SAMPLE_ORGANIZATIONS) {
    const orgDir = path.join(OUT_DIR, org.key);
    await fs.mkdir(orgDir, { recursive: true });

    for (const document of org.documents) {
      const bytes = await buildPdf(document, org.name);
      const target = path.join(orgDir, document.filename);
      await fs.writeFile(target, bytes);

      const kb = (bytes.byteLength / 1024).toFixed(0);
      console.log(
        `  ${org.key}/${document.filename}  —  ${document.pages.length} pages, ${kb} KB`,
      );
      total += 1;
    }
  }

  console.log(`\nGenerated ${total} PDF(s) in sample-data/pdfs/`);
}

main().catch((e) => {
  console.error("Failed to generate sample PDFs:", e);
  process.exit(1);
});

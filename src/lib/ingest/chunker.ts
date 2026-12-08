/**
 * Structure-aware chunking.
 *
 * Policy PDFs are hierarchical: numbered sections, headed clauses, bullet
 * lists. Fixed-width chunking cuts eligibility rules in half, which is exactly
 * the content the decision layer depends on. So:
 *
 *   1. A SECTION IS A HARD BOUNDARY. A new heading always starts a new chunk.
 *      Merging "Returns" with "Non-returnable items" would let a retrieval hit
 *      on one cite the page of the other, and the page citation is part of the
 *      product promise.
 *   2. Inside a section, paragraphs are packed up to a target size.
 *   3. Bullet list items stay atomic — a clause is never split mid-condition.
 *   4. Overlap is carried only WITHIN a section, so a rule that straddles a
 *      pack boundary still appears intact in one chunk.
 *   5. Each chunk records the page range of the blocks it actually contains,
 *      which is what the citation reports.
 */
import { config } from "@/lib/config";
import type { PdfPage } from "@/lib/ingest/pdf";

export interface Chunk {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  heading: string;
  text: string;
  tokenCount: number;
}

/** Rough token estimate (~4 chars/token for English prose). */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.round(text.length / 4));
}

const HEADING_PATTERNS: RegExp[] = [
  /^\s*(?:SECTION|Section|ARTICLE|Article|APPENDIX|Appendix)\s+[\dIVXA-Z]+[.:)]?\s*(.*)$/,
  /^\s*\d+(?:\.\d+)*[.)]?\s+([A-Z][^.]{2,80})$/,
  /^\s*([A-Z][A-Z0-9 &/,'()-]{4,70})\s*$/, // ALL-CAPS heading line
  /^\s*#{1,4}\s+(.*)$/,
];

function detectHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return null;
  // A line ending in sentence punctuation is prose, not a heading.
  if (/[.;,]$/.test(trimmed) && !/^\s*(?:SECTION|Section)\b/.test(trimmed)) return null;

  for (const pattern of HEADING_PATTERNS) {
    const m = pattern.exec(trimmed);
    if (m) {
      const captured = m[1]?.trim();
      // "SECTION 3. RESTRICTED GOODS" -> prefer the descriptive part.
      return (captured && captured.length >= 3 ? captured : trimmed).slice(0, 90);
    }
  }
  return null;
}

const BULLET = /^\s*(?:[-*•●▪·]|\(?[a-z]\)|\(?[ivx]+\)|\d+[.)])\s+/;

/**
 * A running page header repeats the document title on every page. Left in, it
 * pollutes the lexical index (every chunk matches the title) and corrupts
 * headings. Detected by appearing on most pages.
 */
function detectRepeatedLines(pages: PdfPage[]): Set<string> {
  if (pages.length < 3) return new Set();

  const counts = new Map<string, number>();
  for (const page of pages) {
    // Only the first and last two lines can be a running header/footer.
    const lines = page.text.split("\n").map((l) => l.trim()).filter(Boolean);
    // A page with one or two lines has overlapping head and tail slices, so
    // candidates are de-duplicated PER PAGE: a line must appear on several
    // distinct pages to count as a running header, not twice on one page.
    const candidates = new Set([...lines.slice(0, 2), ...lines.slice(-2)]);
    for (const line of candidates) {
      if (line.length < 8 || line.length > 120) continue;
      counts.set(line, (counts.get(line) ?? 0) + 1);
    }
  }

  // A running header appears on most pages. The floor of 2 matters only for
  // very short documents, where it must still be at least two distinct pages.
  const threshold = Math.max(2, Math.ceil(pages.length * 0.6));
  const repeated = new Set<string>();
  for (const [line, count] of counts) {
    if (count >= threshold) repeated.add(line);
  }
  return repeated;
}

/** A page-footer line like "Page 3 of 7". */
function isPageFooter(line: string): boolean {
  return /^\s*(?:page\s+)?\d+\s*(?:of|\/)\s*\d+\s*$/i.test(line) || /^\s*-?\s*\d{1,3}\s*-?\s*$/.test(line);
}

interface Block {
  text: string;
  page: number;
  isBullet: boolean;
}

interface Section {
  heading: string;
  blocks: Block[];
}

/** Splits the document into sections, each holding its paragraph blocks. */
function toSections(pages: PdfPage[]): Section[] {
  const repeated = detectRepeatedLines(pages);
  const sections: Section[] = [];
  let current: Section = { heading: "", blocks: [] };

  const pushSection = () => {
    if (current.blocks.length > 0 || current.heading) sections.push(current);
  };

  for (const page of pages) {
    const lines = page.text.split("\n");
    let buffer: string[] = [];

    const flushParagraph = (isBullet = false) => {
      const text = buffer.join(" ").replace(/\s+/g, " ").trim();
      if (text) current.blocks.push({ text, page: page.pageNumber, isBullet });
      buffer = [];
    };

    for (const line of lines) {
      const trimmed = line.trim();

      if (!trimmed || repeated.has(trimmed) || isPageFooter(trimmed)) {
        flushParagraph();
        continue;
      }

      const heading = detectHeading(trimmed);
      if (heading) {
        flushParagraph();
        pushSection();
        current = { heading, blocks: [] };
        continue;
      }

      if (BULLET.test(line)) {
        // Each bullet is its own block so individual clauses stay atomic.
        flushParagraph();
        buffer.push(trimmed);
        flushParagraph(true);
        continue;
      }

      buffer.push(trimmed);
    }
    flushParagraph();
  }

  pushSection();
  return sections.filter((s) => s.blocks.length > 0 || s.heading.length > 0);
}

export function chunkPages(pages: PdfPage[]): Chunk[] {
  const { targetChars, overlapChars, minChars } = config.chunking;
  const sections = toSections(pages);
  const chunks: Chunk[] = [];

  for (const section of sections) {
    // A section with only a heading and no body is not worth indexing alone.
    if (section.blocks.length === 0) continue;

    const packs: Block[][] = [];
    let pack: Block[] = [];
    let packChars = 0;

    const closePack = () => {
      if (pack.length === 0) return;
      packs.push(pack);

      // Overlap tail, taken only from within this section.
      const tail: Block[] = [];
      let tailChars = 0;
      for (let i = pack.length - 1; i >= 0 && tailChars < overlapChars; i -= 1) {
        const block = pack[i]!;
        // Never make the tail the entire pack — that would loop.
        if (tail.length >= pack.length - 1) break;
        tail.unshift(block);
        tailChars += block.text.length;
      }
      pack = tail;
      packChars = tailChars;
    };

    for (const block of section.blocks) {
      // Split a single oversized paragraph on sentence boundaries.
      if (block.text.length > targetChars * 1.5) {
        closePack();
        if (pack.length > 0) {
          packs.push(pack);
          pack = [];
          packChars = 0;
        }
        for (const piece of splitLongText(block.text, targetChars)) {
          packs.push([{ text: piece, page: block.page, isBullet: block.isBullet }]);
        }
        continue;
      }

      if (packChars + block.text.length > targetChars && packChars >= minChars) {
        closePack();
      }
      pack.push(block);
      packChars += block.text.length + 1;
    }

    if (pack.length > 0) {
      const last = packs.at(-1);
      const packText = pack.map((b) => b.text).join("\n");
      // Drop a trailing pack that is nothing but the previous pack's overlap.
      if (!last || !last.map((b) => b.text).join("\n").includes(packText)) {
        packs.push(pack);
      }
    }

    for (const blocks of packs) {
      const body = blocks.map((b) => b.text).join("\n");
      const pageNumbers = blocks.map((b) => b.page);
      // The heading is prefixed so retrieval and the LLM both see the section
      // context, and the BM25 index can weight it.
      const text = section.heading ? `${section.heading}\n${body}` : body;

      chunks.push({
        chunkIndex: chunks.length,
        pageStart: Math.min(...pageNumbers),
        pageEnd: Math.max(...pageNumbers),
        heading: section.heading,
        text,
        tokenCount: estimateTokens(text),
      });
    }
  }

  return chunks
    .filter((c) => c.text.trim().length >= 24)
    .map((c, i) => ({ ...c, chunkIndex: i }));
}

function splitLongText(text: string, targetChars: number): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [text];
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (buf.length + s.length > targetChars && buf) {
      out.push(buf.trim());
      buf = "";
    }
    buf += s;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

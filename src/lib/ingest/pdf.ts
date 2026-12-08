/**
 * PDF text extraction with per-page fidelity.
 *
 * We use pdfjs-dist's legacy (Node) build and read the text layer page by page.
 * Page granularity is essential: the brief requires citations of the form
 * "Scholarship_Rules.pdf — Page 4", and the 20-page limit must be validated
 * before any processing work is done.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AppError } from "@/lib/util/errors";

/**
 * Resolves a file inside the installed pdfjs-dist package.
 *
 * This needs more care than a bare `createRequire(import.meta.url)`. Next's
 * bundler rewrites `import.meta.url` in server code to a virtual specifier such
 * as `[project]/src/lib/ingest/pdf.ts`, so a resolve against it yields a path
 * pdf.js then fails to import ("Cannot find package '[project]'"). The package
 * itself is in `serverExternalPackages`, but this module is not.
 *
 * So: try each plausible base, and only accept a result that actually exists on
 * disk. Under tsx, vitest and `next dev`/`next start` alike, one of them does.
 */
function resolvePdfjsFile(specifier: string): string {
  const bases = [
    // Real file URL of this module, when the runtime gives us one.
    import.meta.url.startsWith("file:") ? import.meta.url : null,
    // The project root — correct for a normal install, hoisted or not.
    pathToFileURL(path.join(process.cwd(), "package.json")).href,
  ].filter((b): b is string => typeof b === "string");

  for (const base of bases) {
    try {
      const resolved = createRequire(base).resolve(specifier);
      if (fs.existsSync(resolved)) return resolved;
    } catch {
      // Try the next base.
    }
  }

  throw AppError.internal(
    `Could not locate "${specifier}". Is pdfjs-dist installed? Try reinstalling dependencies.`,
  );
}

export interface PdfPage {
  pageNumber: number;
  text: string;
}

export interface PdfExtraction {
  pageCount: number;
  pages: PdfPage[];
  totalChars: number;
}

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfjsPromise: Promise<Pdfjs> | null = null;

/**
 * Lazily loads pdf.js, configured for Node.
 *
 * The legacy build avoids the browser-only APIs the modern build assumes. In
 * Node there is no DOM worker, so pdf.js falls back to its "fake worker" — but
 * it still needs `workerSrc` to point at a resolvable module, hence the
 * require.resolve. `standardFontDataUrl` lets it load the built-in font metrics
 * for the standard 14 fonts instead of warning on every page.
 */
async function loadPdfjs(): Promise<Pdfjs> {
  pdfjsPromise ??= (async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = resolvePdfjsFile(
      "pdfjs-dist/legacy/build/pdf.worker.mjs",
    );
    return pdfjs;
  })();
  return pdfjsPromise;
}

/** Directory holding pdf.js's bundled metrics for the standard 14 fonts. */
function standardFontDataUrl(): string {
  return `${path.dirname(resolvePdfjsFile("pdfjs-dist/package.json"))}/standard_fonts/`;
}

/**
 * Shared parser options: no eval, no network, bundled font metrics.
 *
 * `data` is a COPY on purpose. pdf.js transfers ownership of the buffer it is
 * given and leaves the caller's view detached, which would break any later read
 * of the same bytes (we parse twice — once for the page count, once for the
 * text — and then write the original file to disk).
 */
function documentOptions(bytes: Uint8Array) {
  return {
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: false,
    standardFontDataUrl: standardFontDataUrl(),
  };
}

/** Normalises whitespace while preserving paragraph and list structure. */
function cleanPageText(raw: string): string {
  return raw
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    // Join words hyphenated across a line break.
    .replace(/(\w)-\n(\w)/g, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Reconstructs page text from pdf.js text items, inserting newlines where the
 * vertical position jumps. Without this, bulleted policy clauses collapse into
 * one run-on line and both chunking and rule extraction degrade badly.
 */
function itemsToText(items: Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>): string {
  let out = "";
  let lastY: number | null = null;

  for (const item of items) {
    const str = item.str ?? "";
    const y = item.transform?.[5];

    if (lastY !== null && typeof y === "number" && Math.abs(y - lastY) > 2) {
      out += "\n";
    } else if (out && !out.endsWith(" ") && !out.endsWith("\n") && str && !str.startsWith(" ")) {
      out += " ";
    }

    out += str;
    if (item.hasEOL) out += "\n";
    if (typeof y === "number") lastY = y;
  }
  return out;
}

/**
 * Reads how many pages a PDF has without extracting any text.
 * Used to reject over-long documents cheaply, before processing.
 */
export async function readPdfPageCount(bytes: Uint8Array): Promise<number> {
  const pdfjs = await loadPdfjs();
  try {
    const doc = await pdfjs.getDocument(documentOptions(bytes)).promise;
    const count = doc.numPages;
    await doc.destroy();
    return count;
  } catch (e) {
    throw new AppError(
      "INVALID_PDF",
      "That file could not be read as a PDF. Please check it is a valid, unencrypted PDF.",
      400,
      { cause: e instanceof Error ? e.message : String(e) },
    );
  }
}

export async function extractPdf(bytes: Uint8Array): Promise<PdfExtraction> {
  const pdfjs = await loadPdfjs();

  let doc;
  try {
    doc = await pdfjs.getDocument(documentOptions(bytes)).promise;
  } catch (e) {
    throw new AppError(
      "INVALID_PDF",
      "That file could not be read as a PDF. Please check it is a valid, unencrypted PDF.",
      400,
      { cause: e instanceof Error ? e.message : String(e) },
    );
  }

  try {
    const pages: PdfPage[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = cleanPageText(itemsToText(content.items as never[]));
      pages.push({ pageNumber: n, text });
      page.cleanup();
    }

    const totalChars = pages.reduce((sum, p) => sum + p.text.length, 0);

    if (totalChars < 40) {
      throw new AppError(
        "INVALID_PDF",
        "No readable text was found in that PDF. Scanned or image-only PDFs need OCR, which this MVP does not perform.",
        422,
      );
    }

    return { pageCount: doc.numPages, pages, totalChars };
  } finally {
    await doc.destroy();
  }
}

/** Cheap magic-byte check so obviously wrong uploads fail fast and clearly. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  // "%PDF-" may be preceded by a small amount of junk in the wild.
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

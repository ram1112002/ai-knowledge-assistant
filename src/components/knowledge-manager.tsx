"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

export interface DocumentSummary {
  id: string;
  filename: string;
  byteSize: number;
  pageCount: number;
  chunkCount: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  ruleCount: number;
}

interface Limits {
  maxDocuments: number;
  maxPages: number;
  maxBytes: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function KnowledgeManager({
  initialDocuments,
  limits,
}: {
  initialDocuments: DocumentSummary[];
  limits: Limits;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [documents] = useState(initialDocuments);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const atLimit = documents.length >= limits.maxDocuments;

  async function upload(file: File) {
    setError(null);
    setNotice(null);

    // Mirror the server's checks so obvious problems are reported instantly.
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setError(`"${file.name}" is not a PDF. Only PDF documents can be uploaded.`);
      return;
    }
    if (file.size > limits.maxBytes) {
      setError(
        `"${file.name}" is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.maxBytes)} per PDF.`,
      );
      return;
    }

    setUploading(true);
    const body = new FormData();
    body.append("file", file);

    try {
      const response = await fetch("/api/documents", { method: "POST", body });
      const data = await response.json();

      if (!response.ok) {
        setError(data?.error?.message ?? "The upload failed.");
      } else {
        const warnings: string[] = data.warnings ?? [];
        setNotice(
          `Processed "${data.document.filename}": ${data.document.pageCount} page(s), ` +
            `${data.document.chunkCount} indexed passage(s), ${data.rulesExtracted} decision rule(s) extracted.` +
            (warnings.length > 0 ? ` ${warnings.join(" ")}` : ""),
        );
        router.refresh();
      }
    } catch {
      setError("The upload could not be sent. Check that the server is running.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove(id: string, filename: string) {
    if (!window.confirm(`Delete "${filename}"? Its passages and extracted rules are removed too.`)) {
      return;
    }
    setError(null);
    setNotice(null);

    const response = await fetch(`/api/documents/${id}`, { method: "DELETE" });
    const data = await response.json();
    if (!response.ok) {
      setError(data?.error?.message ?? "The document could not be deleted.");
      return;
    }
    setNotice(`Deleted "${filename}".`);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files[0];
          if (file && !atLimit) void upload(file);
        }}
        className={`card border-2 border-dashed p-8 text-center transition-colors ${
          dragging ? "border-brand-500 bg-brand-50 dark:bg-brand-950/30" : ""
        } ${atLimit ? "opacity-60" : ""}`}
      >
        <p className="mb-1 font-medium">
          {atLimit ? "Document limit reached" : "Drop a PDF here, or choose a file"}
        </p>
        <p className="mb-4 text-sm muted">
          {atLimit
            ? `Delete one of your ${limits.maxDocuments} documents to upload another.`
            : `${documents.length} of ${limits.maxDocuments} used · max ${limits.maxPages} pages · max ${formatBytes(limits.maxBytes)}`}
        </p>

        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <button
          type="button"
          className="btn-primary"
          disabled={uploading || atLimit}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? "Processing…" : "Choose PDF"}
        </button>

        {uploading && (
          <p className="mt-3 text-xs muted">
            Extracting text, chunking, embedding and extracting decision rules. This can take a
            few seconds.
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="card border-red-300 bg-red-50 p-3.5 text-sm text-red-700
                                   dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </p>
      )}
      {notice && (
        <p className="card border-emerald-300 bg-emerald-50 p-3.5 text-sm text-emerald-800
                      dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {notice}
        </p>
      )}

      {documents.length === 0 ? (
        <p className="py-8 text-center text-sm muted">No documents yet.</p>
      ) : (
        <div className="card divide-y overflow-hidden">
          {documents.map((doc) => (
            <div key={doc.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{doc.filename}</p>
                <p className="mt-0.5 text-xs muted">
                  {doc.pageCount} page{doc.pageCount === 1 ? "" : "s"} ·{" "}
                  {formatBytes(doc.byteSize)} · {doc.chunkCount} passage
                  {doc.chunkCount === 1 ? "" : "s"} · {doc.ruleCount} rule
                  {doc.ruleCount === 1 ? "" : "s"} · {doc.createdAt}
                </p>
                {doc.errorMessage && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">{doc.errorMessage}</p>
                )}
              </div>

              <span
                className={`badge ${
                  doc.status === "ready"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : doc.status === "failed"
                      ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                      : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                }`}
              >
                {doc.status}
              </span>

              <button type="button" className="btn-danger !px-3 !py-1.5 text-xs"
                      onClick={() => void remove(doc.id, doc.filename)}>
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

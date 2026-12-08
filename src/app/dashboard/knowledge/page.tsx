import { requireOrg } from "@/lib/auth/session";
import { config } from "@/lib/config";
import { listDocuments, listRules } from "@/lib/db/repositories";
import { KnowledgeManager } from "@/components/knowledge-manager";

export default async function KnowledgePage() {
  const org = await requireOrg();
  const documents = listDocuments(org.id);
  const rules = listRules(org.id);

  const ruleCountByDoc = new Map<string, number>();
  for (const rule of rules) {
    if (!rule.document_id) continue;
    ruleCountByDoc.set(rule.document_id, (ruleCountByDoc.get(rule.document_id) ?? 0) + 1);
  }

  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-semibold">Knowledge base</h1>
        <p className="mt-1 text-sm muted">
          Up to {config.limits.maxDocumentsPerOrg} PDFs, {config.limits.maxPagesPerPdf} pages and{" "}
          {Math.round(config.limits.maxPdfBytes / 1024 / 1024)} MB each.
        </p>
      </div>

      <KnowledgeManager
        initialDocuments={documents.map((d) => ({
          id: d.id,
          filename: d.filename,
          byteSize: d.byte_size,
          pageCount: d.page_count,
          chunkCount: d.chunk_count,
          status: d.status,
          errorMessage: d.error_message,
          createdAt: d.created_at,
          ruleCount: ruleCountByDoc.get(d.id) ?? 0,
        }))}
        limits={{
          maxDocuments: config.limits.maxDocumentsPerOrg,
          maxPages: config.limits.maxPagesPerPdf,
          maxBytes: config.limits.maxPdfBytes,
        }}
      />
    </div>
  );
}

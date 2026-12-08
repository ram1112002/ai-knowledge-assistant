import Link from "next/link";
import { requireOrg } from "@/lib/auth/session";
import { config } from "@/lib/config";
import {
  countChunks,
  listDocuments,
  listRules,
  usageSummary,
} from "@/lib/db/repositories";

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card p-5">
      <p className="text-xs uppercase tracking-wide muted">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs muted">{hint}</p>}
    </div>
  );
}

export default async function OverviewPage() {
  const org = await requireOrg();
  const documents = listDocuments(org.id);
  const rules = listRules(org.id);
  const usage = usageSummary(org.id);
  const chunks = countChunks(org.id);
  const ready = documents.filter((d) => d.status === "ready").length;

  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-semibold">Overview</h1>
        <p className="mt-1 text-sm muted">
          Everything on this page is scoped to {org.name} only.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Documents"
          value={`${documents.length} / ${config.limits.maxDocumentsPerOrg}`}
          hint={`${ready} ready · ${chunks} indexed passages`}
        />
        <Stat
          label="Decision rules"
          value={rules.length}
          hint={`${rules.filter((r) => r.enabled === 1).length} enabled · ${
            new Set(rules.map((r) => r.category)).size
          } categories`}
        />
        <Stat
          label="Questions asked"
          value={usage.total}
          hint={`${usage.answered} answered · ${usage.noKnowledge} no-knowledge`}
        />
        <Stat
          label="Decisions executed"
          value={usage.totalDecisions}
          hint={usage.total > 0 ? `avg ${usage.avgLatencyMs} ms per question` : "no traffic yet"}
        />
      </div>

      {documents.length === 0 && (
        <div className="card border-brand-200 bg-brand-50 p-6 dark:border-brand-900 dark:bg-brand-950/40">
          <h2 className="mb-1.5 font-semibold">Start by uploading a PDF</h2>
          <p className="mb-4 text-sm muted">
            Your assistant answers only from your own documents. Until you upload one, it will
            correctly say it has nothing to answer from.
          </p>
          <Link href="/dashboard/knowledge" className="btn-primary">
            Upload a document
          </Link>
        </div>
      )}

      <section className="card p-6">
        <h2 className="mb-1 font-semibold">How a question is answered</h2>
        <p className="mb-5 text-sm muted">
          Two language-model calls, four deterministic decision models, and application logic in
          between. The assistant preview on the Assistant page shows this trace per question.
        </p>
        <ol className="space-y-3 text-sm">
          {[
            ["1", "Tenant resolution", "application", "The assistant token resolves to exactly one organization, server-side."],
            ["2", "Understand & decompose", "llm", "The LLM classifies the question, extracts the facts the visitor stated, and proposes independent decision tasks. It does not decide anything."],
            ["3", "Hybrid retrieval", "retrieval", "BM25 and a vector channel are fused by reciprocal rank fusion across several query phrasings, scoped to this organization's index."],
            ["4", "System 1 decisions", "system1", "Boolean, Choice, Score and Classification models run concurrently. Pure functions, no network, microseconds each."],
            ["5", "Combine", "application", "A fixed precedence policy reduces the decisions to one verdict. A failed hard requirement is dispositive."],
            ["6", "Grounding gate", "application", "A coverage threshold decides whether answering is permitted at all."],
            ["7", "Generate", "llm", "The LLM turns the evidence and the computed outcomes into prose, and must report the decisions faithfully."],
          ].map(([n, title, engine, body]) => (
            <li key={n} className="flex gap-3">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full
                               bg-ink-100 text-xs font-semibold dark:bg-ink-800">
                {n}
              </span>
              <div>
                <p className="font-medium">
                  {title}{" "}
                  <span
                    className={`badge ml-1 ${
                      engine === "llm"
                        ? "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-300"
                        : engine === "system1"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                          : engine === "retrieval"
                            ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                    }`}
                  >
                    {engine === "llm" ? "LLM" : engine === "system1" ? "System 1" : engine === "retrieval" ? "retrieval" : "app logic"}
                  </span>
                </p>
                <p className="muted">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

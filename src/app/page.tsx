import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOrg } from "@/lib/auth/session";
import { llmStatus } from "@/lib/llm";
import { config } from "@/lib/config";

const PIPELINE = [
  { label: "Visitor question", engine: "" },
  { label: "Tenant resolution", engine: "application" },
  { label: "Understand & decompose", engine: "llm" },
  { label: "Hybrid retrieval", engine: "retrieval" },
  { label: "System 1 decisions (parallel)", engine: "system1" },
  { label: "Combine results", engine: "application" },
  { label: "Grounding gate", engine: "application" },
  { label: "Generate answer", engine: "llm" },
  { label: "Answer + references", engine: "" },
];

const ENGINE_STYLES: Record<string, string> = {
  llm: "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-300",
  system1: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  application: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  retrieval: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  "": "bg-ink-100 text-ink-700 dark:bg-ink-800 dark:text-ink-300",
};

export default async function HomePage() {
  const org = await getCurrentOrg();
  if (org) redirect("/dashboard");

  const status = llmStatus();

  return (
    <main className="mx-auto max-w-5xl px-5 py-16">
      <header className="mb-12">
        <p className="mb-3 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs muted">
          <span className={`h-2 w-2 rounded-full ${status.live ? "bg-emerald-500" : "bg-amber-500"}`} />
          {status.live ? "Live language model connected" : "Running the offline deterministic provider"}
        </p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          AI Knowledge &amp; Decision Assistant
        </h1>
        <p className="mt-4 max-w-2xl text-lg muted">
          A multi-tenant SaaS assistant that answers from an organization&apos;s own PDFs.
          The language model reads and writes language; deterministic System&nbsp;1 models make
          every decision.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/register" className="btn-primary">Create an organization</Link>
          <Link href="/login" className="btn-secondary">Sign in</Link>
          <a href="/embed-demo.html" className="btn-secondary" target="_blank" rel="noreferrer">
            See an embedded assistant
          </a>
        </div>
      </header>

      <section className="card mb-8 p-6">
        <h2 className="mb-1 text-lg font-semibold">The question pipeline</h2>
        <p className="mb-5 text-sm muted">
          Each stage is labelled by what actually runs it. Only two stages call a language model.
        </p>
        <ol className="flex flex-wrap items-center gap-2">
          {PIPELINE.map((step, i) => (
            <li key={step.label} className="flex items-center gap-2">
              <span className={`badge ${ENGINE_STYLES[step.engine]}`}>
                {step.label}
              </span>
              {i < PIPELINE.length - 1 && <span className="muted text-xs">→</span>}
            </li>
          ))}
        </ol>
        <div className="mt-5 flex flex-wrap gap-4 text-xs muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-brand-500" /> LLM (language only)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> System 1 decision models
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Application logic
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-violet-500" /> Retrieval
          </span>
        </div>
      </section>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            title: "Four decision models",
            body: "Boolean (tri-state rule engine), Choice (centroid classifier with abstention), Score (weighted linear), Classification (linear features). No LLM in any of them.",
          },
          {
            title: "Hybrid retrieval",
            body: "BM25 over heading-weighted terms, fused with a vector channel by reciprocal rank fusion, across several LLM-written queries.",
          },
          {
            title: "Grounded or silent",
            body: "A coverage threshold decides whether an answer is permitted at all. Below it, the assistant says the knowledge base does not cover it.",
          },
          {
            title: "Strict tenancy",
            body: `Every tenant read is org-scoped at the repository boundary. Limits: ${config.limits.maxDocumentsPerOrg} PDFs, ${config.limits.maxPagesPerPdf} pages, ${Math.round(config.limits.maxPdfBytes / 1024 / 1024)} MB each.`,
          },
        ].map((f) => (
          <div key={f.title} className="card p-5">
            <h3 className="mb-2 text-sm font-semibold">{f.title}</h3>
            <p className="text-sm muted">{f.body}</p>
          </div>
        ))}
      </div>
    </main>
  );
}

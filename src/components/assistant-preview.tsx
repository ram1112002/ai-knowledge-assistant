"use client";

/**
 * Dashboard-only preview: asks a question through the real /api/ask endpoint
 * and renders the full pipeline trace. This is the surface that makes the
 * LLM / System 1 / application-logic separation visible, and it is the view
 * used in the demo video.
 *
 * The trace is only returned when the caller holds a dashboard session for the
 * same organization — an anonymous visitor never receives it.
 */

import { useState } from "react";
import { AnswerBody } from "@/components/answer-body";

interface Reference {
  filename: string;
  page: string;
  heading: string;
  snippet: string;
  label: string;
}

interface Decision {
  kind: string;
  taskId: string;
  question: string;
  value: unknown;
  confidence: number;
  explanation: string;
  model: string;
  elapsedMs: number;
  band?: string;
  abstained?: boolean;
  margin?: number;
  satisfied?: Array<{ label: string }>;
  failed?: Array<{ label: string }>;
  missingFacts?: string[];
  components?: Array<{ name: string; raw: number; contribution: number }>;
  ranked?: Array<{ option: string; score: number }>;
  provenance?: Array<{ ruleName?: string; filename?: string; page?: number | null; quote?: string }>;
}

interface Trace {
  understanding: {
    questionType: string;
    intent: string;
    topics: string[];
    facts: Array<{ key: string; value: unknown; evidence: string }>;
    decisionTasks: Array<{ id: string; type: string; question: string }>;
    retrievalQueries: string[];
    missingInfo: string[];
    engine: string;
    live: boolean;
  };
  retrieval: {
    chunksConsidered: number;
    chunksUsed: number;
    coverage: number;
    queriesRun: number;
    denseChannelAvailable: boolean;
  };
  decisions: Decision[];
  combined: {
    verdict: string;
    confidence: number;
    summary: string;
    blockers: string[];
    met: string[];
    missingFacts: string[];
    score: { value: number; band: string } | null;
    category: string | null;
  };
  stages: Array<{ stage: string; detail: string; elapsedMs: number; engine: string }>;
  totalMs: number;
  degraded: boolean;
  degradedReason: string;
}

interface AskResponse {
  answer: string;
  outcome: string;
  confidence: number;
  references: Reference[];
  followUp: string;
  trace?: Trace;
}

const ENGINE_BADGE: Record<string, string> = {
  llm: "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-300",
  system1: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  application: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  retrieval: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
};

const ENGINE_LABEL: Record<string, string> = {
  llm: "LLM",
  system1: "System 1",
  application: "app logic",
  retrieval: "retrieval",
};

export function AssistantPreview({
  token,
  orgName,
  hasDocuments,
}: {
  token: string;
  orgName: string;
  hasDocuments: boolean;
}) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AskResponse | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(text: string) {
    const q = text.trim();
    if (!q) return;

    setPending(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, question: q, includeTrace: true }),
      });
      const data = await response.json();

      if (!response.ok) {
        setError(data?.error?.message ?? "The request failed.");
      } else {
        setResult(data);
      }
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card p-6">
      <h2 className="mb-1 font-semibold">Test the pipeline</h2>
      <p className="mb-4 text-sm muted">
        Ask {orgName}&apos;s assistant a question and see exactly which component produced which
        part of the answer.
      </p>

      {!hasDocuments && (
        <p className="mb-4 card border-amber-300 bg-amber-50 p-3 text-sm text-amber-900
                      dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          No documents are ready yet, so the assistant will correctly report that it has nothing
          to answer from.
        </p>
      )}

      <form
        onSubmit={(e) => { e.preventDefault(); void run(question); }}
        className="flex flex-wrap gap-2"
      >
        <input
          className="input min-w-[240px] flex-1"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. I'm a second-year student with a 3.8 GPA and a sports scholarship — can I get the merit award?"
        />
        <button type="submit" className="btn-primary" disabled={pending || !question.trim()}>
          {pending ? "Running…" : "Ask"}
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-4 card border-red-300 bg-red-50 p-3.5 text-sm text-red-700
                                   dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-6 space-y-5">
          {/* ---- answer ---- */}
          <div className="card p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span
                className={`badge ${
                  result.outcome === "answered"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : result.outcome === "needs_human"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                      : "bg-ink-100 text-ink-700 dark:bg-ink-800 dark:text-ink-300"
                }`}
              >
                {result.outcome.replace(/_/g, " ")}
              </span>
              <span className="badge bg-ink-100 dark:bg-ink-800">
                confidence {(result.confidence * 100).toFixed(0)}%
              </span>
              {result.trace && (
                <span className="badge bg-ink-100 dark:bg-ink-800">
                  {result.trace.totalMs.toFixed(0)} ms
                </span>
              )}
              {result.trace?.degraded && (
                <span className="badge bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                  degraded
                </span>
              )}
            </div>

            <AnswerBody text={result.answer} />

            {result.followUp && (
              <p className="mt-3 border-t pt-3 text-sm muted">{result.followUp}</p>
            )}

            {result.references.length > 0 && (
              <div className="mt-4 border-t pt-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide muted">
                  Sources
                </p>
                <ul className="space-y-2">
                  {result.references.map((ref, i) => (
                    <li key={i} className="text-sm">
                      <p className="font-medium">{ref.label}</p>
                      {ref.heading && <p className="text-xs muted">{ref.heading}</p>}
                      <p className="mt-0.5 text-xs muted">{ref.snippet}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {result.trace && <TraceView trace={result.trace} />}
        </div>
      )}
    </section>
  );
}

function TraceView({ trace }: { trace: Trace }) {
  return (
    <div className="space-y-5">
      {/* ---- stages ---- */}
      <div className="card p-5">
        <h3 className="mb-3 text-sm font-semibold">Pipeline stages</h3>
        <ol className="space-y-2">
          {trace.stages.map((stage) => (
            <li key={stage.stage} className="flex flex-wrap items-baseline gap-2 text-sm">
              <span className={`badge ${ENGINE_BADGE[stage.engine] ?? "bg-ink-100 dark:bg-ink-800"}`}>
                {ENGINE_LABEL[stage.engine] ?? stage.engine}
              </span>
              <span className="font-medium">{stage.stage.replace(/_/g, " ")}</span>
              <span className="text-xs muted tabular-nums">{stage.elapsedMs.toFixed(1)} ms</span>
              <span className="w-full text-xs muted">{stage.detail}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* ---- understanding ---- */}
      <div className="card p-5">
        <h3 className="mb-1 text-sm font-semibold">
          Step 2 — Understanding{" "}
          <span className={`badge ml-1 ${ENGINE_BADGE.llm}`}>LLM</span>
        </h3>
        <p className="mb-3 text-xs muted">
          {trace.understanding.engine}
          {trace.understanding.live ? "" : " (deterministic offline provider)"}
        </p>

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide muted">Question type</dt>
            <dd className="font-medium">{trace.understanding.questionType.replace(/_/g, " ")}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide muted">Intent</dt>
            <dd>{trace.understanding.intent || "—"}</dd>
          </div>
        </dl>

        {trace.understanding.facts.length > 0 && (
          <div className="mt-4">
            <p className="mb-1.5 text-xs uppercase tracking-wide muted">
              Facts extracted from the question
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {trace.understanding.facts.map((fact) => (
                <li key={fact.key}
                    className="badge bg-brand-50 text-brand-900 dark:bg-brand-950 dark:text-brand-300"
                    title={fact.evidence}>
                  <code className="font-mono">{fact.key}</code>
                  <span className="mx-1">=</span>
                  <strong>{String(fact.value)}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        {trace.understanding.decisionTasks.length > 0 && (
          <div className="mt-4">
            <p className="mb-1.5 text-xs uppercase tracking-wide muted">
              Decomposed into {trace.understanding.decisionTasks.length} independent decision task(s)
            </p>
            <ul className="space-y-1">
              {trace.understanding.decisionTasks.map((task) => (
                <li key={task.id} className="text-sm">
                  <span className="badge mr-1.5 bg-emerald-100 text-emerald-800
                                   dark:bg-emerald-950 dark:text-emerald-300">
                    {task.type}
                  </span>
                  {task.question}
                </li>
              ))}
            </ul>
          </div>
        )}

        {trace.understanding.retrievalQueries.length > 0 && (
          <div className="mt-4">
            <p className="mb-1.5 text-xs uppercase tracking-wide muted">
              Generated retrieval queries
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {trace.understanding.retrievalQueries.map((q) => (
                <li key={q} className="badge bg-violet-50 text-violet-900
                                       dark:bg-violet-950 dark:text-violet-300">
                  {q}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ---- retrieval ---- */}
      <div className="card p-5">
        <h3 className="mb-3 text-sm font-semibold">
          Step 3 — Retrieval{" "}
          <span className={`badge ml-1 ${ENGINE_BADGE.retrieval}`}>hybrid</span>
        </h3>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ["Tenant index", `${trace.retrieval.chunksConsidered} passages`],
            ["Selected", `${trace.retrieval.chunksUsed} passages`],
            ["Queries fused", String(trace.retrieval.queriesRun)],
            ["Coverage", trace.retrieval.coverage.toFixed(3)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs uppercase tracking-wide muted">{label}</dt>
              <dd className="font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs muted">
          Channels: BM25 lexical
          {trace.retrieval.denseChannelAvailable ? " + dense vector" : " only"}, combined by
          reciprocal rank fusion.
        </p>
      </div>

      {/* ---- decisions ---- */}
      <div className="card p-5">
        <h3 className="mb-1 text-sm font-semibold">
          Step 4 — System 1 decisions{" "}
          <span className={`badge ml-1 ${ENGINE_BADGE.system1}`}>deterministic, parallel</span>
        </h3>
        <p className="mb-4 text-xs muted">
          {trace.decisions.length} model(s) ran concurrently. No language model is involved in any
          of them.
        </p>

        <div className="grid gap-3 lg:grid-cols-2">
          {trace.decisions.map((decision) => (
            <DecisionCard key={decision.taskId} decision={decision} />
          ))}
        </div>
      </div>

      {/* ---- combination ---- */}
      <div className="card p-5">
        <h3 className="mb-1 text-sm font-semibold">
          Step 5 — Combination{" "}
          <span className={`badge ml-1 ${ENGINE_BADGE.application}`}>app logic</span>
        </h3>
        <p className="mb-3 text-xs muted">
          Verdict <strong>{trace.combined.verdict.replace(/_/g, " ")}</strong> at{" "}
          {(trace.combined.confidence * 100).toFixed(0)}% confidence
          {trace.combined.category && <> · category {trace.combined.category.replace(/_/g, " ")}</>}
          {trace.combined.score && (
            <> · score {trace.combined.score.value}/100 ({trace.combined.score.band})</>
          )}
        </p>

        {trace.combined.summary && (
          <pre className="code whitespace-pre-wrap">{trace.combined.summary}</pre>
        )}
      </div>
    </div>
  );
}

function DecisionCard({ decision }: { decision: Decision }) {
  const valueText =
    decision.value === null
      ? decision.abstained
        ? "abstained"
        : "—"
      : typeof decision.value === "number"
        ? `${decision.value}${decision.band ? ` (${decision.band})` : ""}`
        : String(decision.value);

  const tone =
    decision.value === "true"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
      : decision.value === "false"
        ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
        : decision.value === "unknown" || decision.value === null
          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
          : "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-300";

  return (
    <div className="rounded-lg border p-4">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="badge bg-ink-100 dark:bg-ink-800">{decision.kind}</span>
        <span className={`badge ${tone}`}>{valueText}</span>
        <span className="badge bg-ink-100 dark:bg-ink-800">
          {(decision.confidence * 100).toFixed(0)}%
        </span>
        <span className="text-xs muted tabular-nums">{decision.elapsedMs.toFixed(2)} ms</span>
      </div>

      <p className="mb-1.5 text-sm font-medium">{decision.question}</p>
      <p className="mb-2 text-xs muted">{decision.explanation}</p>

      {decision.satisfied && decision.satisfied.length > 0 && (
        <ul className="mb-1.5 space-y-0.5 text-xs text-emerald-700 dark:text-emerald-400">
          {decision.satisfied.map((c, i) => <li key={i}>✓ {c.label}</li>)}
        </ul>
      )}
      {decision.failed && decision.failed.length > 0 && (
        <ul className="mb-1.5 space-y-0.5 text-xs text-red-700 dark:text-red-400">
          {decision.failed.map((c, i) => <li key={i}>✗ {c.label}</li>)}
        </ul>
      )}
      {decision.missingFacts && decision.missingFacts.length > 0 && (
        <p className="mb-1.5 text-xs text-amber-700 dark:text-amber-400">
          ? missing: {decision.missingFacts.map((f) => f.replace(/_/g, " ")).join(", ")}
        </p>
      )}

      {decision.components && (
        <ul className="mb-1.5 space-y-0.5 text-xs muted">
          {decision.components.map((c) => (
            <li key={c.name} className="flex justify-between gap-2">
              <span>{c.name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}</span>
              <span className="tabular-nums">
                {c.raw.toFixed(2)} → +{c.contribution.toFixed(1)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {decision.ranked && decision.ranked.length > 0 && (
        <ul className="mb-1.5 space-y-0.5 text-xs muted">
          {decision.ranked.slice(0, 4).map((r) => (
            <li key={r.option} className="flex justify-between gap-2">
              <span>{r.option.replace(/_/g, " ")}</span>
              <span className="tabular-nums">{r.score.toFixed(3)}</span>
            </li>
          ))}
        </ul>
      )}

      {decision.provenance && decision.provenance.length > 0 && (
        <div className="mt-2 border-t pt-2 text-xs muted">
          {decision.provenance.slice(0, 3).map((p, i) => (
            <p key={i} className="truncate" title={p.quote}>
              {p.ruleName}
              {p.filename ? ` · ${p.filename}` : ""}
              {p.page ? ` — Page ${p.page}` : ""}
            </p>
          ))}
        </div>
      )}

      <p className="mt-2 font-mono text-[10px] muted">{decision.model}</p>
    </div>
  );
}

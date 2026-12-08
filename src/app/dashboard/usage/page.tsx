import { requireOrg } from "@/lib/auth/session";
import { recentQuestions, usageSummary } from "@/lib/db/repositories";

const OUTCOME_STYLES: Record<string, string> = {
  answered: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  no_knowledge: "bg-ink-100 text-ink-700 dark:bg-ink-800 dark:text-ink-300",
  needs_human: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  error: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
};

export default async function UsagePage() {
  const org = await requireOrg();
  const summary = usageSummary(org.id);
  const recent = recentQuestions(org.id, 40);

  const answeredRate = summary.total > 0 ? (summary.answered / summary.total) * 100 : 0;

  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-semibold">Usage</h1>
        <p className="mt-1 text-sm muted">
          Questions asked of {org.name}&apos;s assistant. Other organizations&apos; traffic is
          never visible here.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: "Questions", value: summary.total },
          { label: "Answered", value: summary.answered, hint: `${answeredRate.toFixed(0)}% of total` },
          { label: "No knowledge", value: summary.noKnowledge, hint: "correctly declined" },
          { label: "Human review", value: summary.needsHuman },
          { label: "Avg latency", value: `${summary.avgLatencyMs} ms` },
        ].map((stat) => (
          <div key={stat.label} className="card p-5">
            <p className="text-xs uppercase tracking-wide muted">{stat.label}</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums">{stat.value}</p>
            {stat.hint && <p className="mt-1 text-xs muted">{stat.hint}</p>}
          </div>
        ))}
      </div>

      <section className="card overflow-hidden">
        <div className="border-b p-5">
          <h2 className="font-semibold">Recent questions</h2>
          <p className="mt-0.5 text-sm muted">
            {summary.totalDecisions} structured decision(s) executed in total.
          </p>
        </div>

        {recent.length === 0 ? (
          <p className="p-8 text-center text-sm muted">
            No questions yet. Try the preview on the Assistant page.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-xs uppercase tracking-wide muted">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Question</th>
                  <th className="px-3 py-2.5 font-medium">Type</th>
                  <th className="px-3 py-2.5 font-medium">Outcome</th>
                  <th className="px-3 py-2.5 text-right font-medium">Conf.</th>
                  <th className="px-3 py-2.5 text-right font-medium">Decisions</th>
                  <th className="px-3 py-2.5 text-right font-medium">Refs</th>
                  <th className="px-5 py-2.5 text-right font-medium">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {recent.map((q) => (
                  <tr key={q.id}>
                    <td className="max-w-md px-5 py-2.5">
                      <p className="truncate" title={q.question}>{q.question}</p>
                      <p className="text-xs muted">{q.created_at}</p>
                    </td>
                    <td className="px-3 py-2.5 text-xs muted">
                      {q.question_type.replace(/_/g, " ")}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`badge ${OUTCOME_STYLES[q.outcome] ?? ""}`}>
                        {q.outcome.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {(q.confidence * 100).toFixed(0)}%
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{q.decision_count}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{q.reference_count}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{q.latency_ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

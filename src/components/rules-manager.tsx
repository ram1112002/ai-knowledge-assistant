"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

export interface RuleSummary {
  id: string;
  name: string;
  category: string;
  decisionType: string;
  /** Raw JSON string as stored. */
  definition: string;
  enabled: boolean;
  sourceDocument: string | null;
  sourcePage: number | null;
  sourceQuote: string;
}

interface ParsedCondition {
  fact: string;
  op: string;
  value?: unknown;
  label?: string;
}

const OP_LABELS: Record<string, string> = {
  eq: "=", neq: "≠", gte: "≥", gt: ">", lte: "≤", lt: "<",
  in: "in", not_in: "not in", is_true: "is true", is_false: "is false", between: "between",
};

function parse(definition: string): { combinator: string; threshold?: number; conditions: ParsedCondition[] } {
  try {
    const parsed = JSON.parse(definition);
    return {
      combinator: parsed.combinator ?? "all",
      threshold: parsed.threshold,
      conditions: Array.isArray(parsed.conditions) ? parsed.conditions : [],
    };
  } catch {
    return { combinator: "all", conditions: [] };
  }
}

export function RulesManager({ initialRules }: { initialRules: RuleSummary[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");

  const categories = useMemo(
    () => [...new Set(initialRules.map((r) => r.category))].sort(),
    [initialRules],
  );

  const visible = filter === "all" ? initialRules : initialRules.filter((r) => r.category === filter);

  async function toggle(id: string, enabled: boolean) {
    setError(null);
    const response = await fetch(`/api/rules/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (!response.ok) {
      const data = await response.json();
      setError(data?.error?.message ?? "Could not update that rule.");
      return;
    }
    router.refresh();
  }

  async function remove(id: string, name: string) {
    if (!window.confirm(`Delete the rule "${name}"?`)) return;
    setError(null);
    const response = await fetch(`/api/rules/${id}`, { method: "DELETE" });
    if (!response.ok) {
      const data = await response.json();
      setError(data?.error?.message ?? "Could not delete that rule.");
      return;
    }
    router.refresh();
  }

  if (initialRules.length === 0) {
    return (
      <div className="card p-8 text-center">
        <p className="mb-1 font-medium">No decision rules yet</p>
        <p className="text-sm muted">
          Upload a policy PDF and rules are extracted from it automatically. Documents without
          checkable conditions produce no rules, which is expected.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" className="card border-red-300 bg-red-50 p-3.5 text-sm text-red-700
                                   dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm muted">Category:</span>
        {["all", ...categories].map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => setFilter(category)}
            className={`badge border px-2.5 py-1 ${
              filter === category
                ? "border-brand-600 bg-brand-600 text-white"
                : "hover:bg-ink-50 dark:hover:bg-ink-800"
            }`}
          >
            {category === "all" ? `all (${initialRules.length})` : category.replace(/_/g, " ")}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {visible.map((rule) => {
          const definition = parse(rule.definition);
          return (
            <div key={rule.id} className={`card p-5 ${rule.enabled ? "" : "opacity-60"}`}>
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">{rule.name}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs muted">
                    <span className="badge bg-ink-100 dark:bg-ink-800">
                      {rule.category.replace(/_/g, " ")}
                    </span>
                    <span className="badge bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      {rule.decisionType}
                    </span>
                    <span>
                      {definition.combinator === "all"
                        ? "all conditions"
                        : definition.combinator === "any"
                          ? "any condition"
                          : `at least ${definition.threshold ?? 1}`}
                    </span>
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs"
                          onClick={() => void toggle(rule.id, !rule.enabled)}>
                    {rule.enabled ? "Disable" : "Enable"}
                  </button>
                  <button type="button" className="btn-danger !px-2.5 !py-1 text-xs"
                          onClick={() => void remove(rule.id, rule.name)}>
                    Delete
                  </button>
                </div>
              </div>

              <ul className="mb-3 space-y-1.5">
                {definition.conditions.map((condition, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-1.5 text-sm">
                    <code className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-xs dark:bg-ink-800">
                      {condition.fact}
                    </code>
                    <span className="muted">{OP_LABELS[condition.op] ?? condition.op}</span>
                    {condition.value !== undefined && (
                      <code className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-xs dark:bg-ink-800">
                        {Array.isArray(condition.value)
                          ? condition.value.join(", ")
                          : String(condition.value)}
                      </code>
                    )}
                    {condition.label && (
                      <span className="w-full text-xs muted">{condition.label}</span>
                    )}
                  </li>
                ))}
              </ul>

              {(rule.sourceDocument || rule.sourceQuote) && (
                <div className="border-t pt-3 text-xs muted">
                  {rule.sourceDocument && (
                    <p className="font-medium">
                      {rule.sourceDocument}
                      {rule.sourcePage ? ` — Page ${rule.sourcePage}` : ""}
                    </p>
                  )}
                  {rule.sourceQuote && <p className="mt-1 italic">“{rule.sourceQuote}”</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

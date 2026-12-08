/**
 * System 1 model #2 — BOOLEAN.
 *
 * Answers "do these circumstances satisfy the rules?" by evaluating the
 * organization's stored, typed rules against the facts extracted from the
 * question. Pure computation: the rule engine does arithmetic and comparisons,
 * nothing more.
 *
 * Multiple rules in a category combine under tri-state AND — every requirement
 * must hold. A single failed rule makes the answer false and names the clause
 * that failed; an undetermined rule makes the answer "unknown" and names the
 * fact the visitor still needs to supply.
 */
import type { DecisionRuleRow } from "@/lib/db/types";
import { evaluateRule, parseRuleDefinition } from "@/lib/decisions/rule-engine";
import type {
  BooleanDecision,
  ConditionOutcome,
  DecisionProvenance,
  FactBag,
  Trivalent,
} from "@/lib/decisions/types";

export interface BooleanModelInput {
  taskId: string;
  question: string;
  rules: DecisionRuleRow[];
  facts: FactBag;
  /** filename lookup for provenance, keyed by document id. */
  documentNames: Map<string, string>;
}

export function runBooleanDecision(input: BooleanModelInput): BooleanDecision {
  const started = performance.now();

  const satisfied: ConditionOutcome[] = [];
  const failed: ConditionOutcome[] = [];
  const unknown: ConditionOutcome[] = [];
  const provenance: DecisionProvenance[] = [];
  const missingFacts = new Set<string>();

  if (input.rules.length === 0) {
    return {
      kind: "boolean",
      taskId: input.taskId,
      question: input.question,
      value: "unknown",
      satisfied, failed, unknown,
      missingFacts: [],
      confidence: 0,
      explanation:
        "No decision rules are configured for this category, so this could not be determined from structured rules.",
      model: "boolean-model/tri-state-rule-engine-v1",
      elapsedMs: Number((performance.now() - started).toFixed(3)),
      provenance,
    };
  }

  let anyFalse = false;
  let anyUnknown = false;
  let ruleErrors = 0;

  for (const rule of input.rules) {
    let evaluation;
    try {
      evaluation = evaluateRule(parseRuleDefinition(rule.definition), input.facts);
    } catch {
      // A malformed rule must not take down the whole decision: skip it, count
      // it, and reflect the reduced coverage in the confidence below.
      ruleErrors += 1;
      continue;
    }

    satisfied.push(...evaluation.satisfied);
    failed.push(...evaluation.failed);
    unknown.push(...evaluation.unknown);
    for (const fact of evaluation.missingFacts) missingFacts.add(fact);

    if (evaluation.result === "false") anyFalse = true;
    if (evaluation.result === "unknown") anyUnknown = true;

    // Only cite rules that actually contributed to the outcome.
    if (evaluation.result !== "unknown" || evaluation.satisfied.length > 0) {
      provenance.push({
        ruleId: rule.id,
        ruleName: rule.name,
        documentId: rule.document_id,
        filename: rule.document_id ? input.documentNames.get(rule.document_id) : undefined,
        page: rule.source_page,
        quote: rule.source_quote || undefined,
      });
    }
  }

  // Tri-state AND across the category's rules.
  const value: Trivalent = anyFalse ? "false" : anyUnknown ? "unknown" : "true";

  const decidedConditions = satisfied.length + failed.length;
  const totalConditions = decidedConditions + unknown.length;
  const coverage = totalConditions === 0 ? 0 : decidedConditions / totalConditions;

  // Confidence reflects how much of the rule set we could actually evaluate.
  // A definite false from one clear failure is high-confidence even if other
  // conditions are unknown — a failed requirement is dispositive.
  let confidence: number;
  if (value === "false") confidence = Math.min(0.97, 0.78 + 0.19 * coverage);
  else if (value === "true") confidence = Math.min(0.95, 0.6 + 0.35 * coverage);
  else confidence = Math.max(0.15, 0.45 * coverage);

  if (ruleErrors > 0) confidence *= Math.max(0.5, 1 - ruleErrors / input.rules.length);

  return {
    kind: "boolean",
    taskId: input.taskId,
    question: input.question,
    value,
    satisfied,
    failed,
    unknown,
    missingFacts: [...missingFacts],
    confidence: Number(confidence.toFixed(3)),
    explanation: explain(value, satisfied, failed, [...missingFacts], ruleErrors),
    model: "boolean-model/tri-state-rule-engine-v1",
    elapsedMs: Number((performance.now() - started).toFixed(3)),
    provenance,
  };
}

function explain(
  value: Trivalent,
  satisfied: ConditionOutcome[],
  failed: ConditionOutcome[],
  missing: string[],
  ruleErrors: number,
): string {
  const parts: string[] = [];

  if (value === "true") {
    parts.push(`All ${satisfied.length} applicable condition(s) are met.`);
  } else if (value === "false") {
    const names = failed.map((f) => f.label).slice(0, 4);
    parts.push(
      `${failed.length} condition(s) are not met: ${names.join("; ")}${failed.length > 4 ? "; …" : ""}.`,
    );
    if (satisfied.length > 0) parts.push(`${satisfied.length} other condition(s) are met.`);
  } else {
    parts.push(
      missing.length > 0
        ? `Cannot be determined — missing: ${missing.map((m) => m.replace(/_/g, " ")).join(", ")}.`
        : "Cannot be determined from the information provided.",
    );
    if (satisfied.length > 0) parts.push(`${satisfied.length} condition(s) are already met.`);
  }

  if (ruleErrors > 0) parts.push(`${ruleErrors} rule(s) could not be parsed and were skipped.`);
  return parts.join(" ");
}

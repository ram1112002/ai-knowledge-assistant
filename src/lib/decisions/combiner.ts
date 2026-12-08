/**
 * Decision combination — APPLICATION LOGIC, not AI.
 *
 * This is the layer the brief singles out: "Application logic for combining
 * decisions and executing the workflow". It takes the independent System 1
 * outputs and reduces them to one overall result plus a human-readable summary
 * that the generation LLM is required to report faithfully.
 *
 * Combination policy, in order of precedence:
 *   1. Any boolean decision that is definitively FALSE  -> overall "not_met"
 *      (a failed hard requirement is dispositive, regardless of other signals)
 *   2. Any boolean decision that is UNKNOWN             -> "indeterminate"
 *      (ask for the missing facts rather than guess)
 *   3. All booleans TRUE                                -> "met"
 *   4. No booleans at all                               -> "informational"
 *
 * The score decision modulates the wording but never overrides a boolean:
 * numbers do not get to overrule rules.
 */
import {
  isBoolean,
  isChoice,
  isFailed,
  isScore,
  type Decision,
} from "@/lib/decisions/types";

export type OverallVerdict = "met" | "not_met" | "indeterminate" | "informational";

export interface CombinedResult {
  verdict: OverallVerdict;
  /** 0..1 aggregate confidence over the decisions that carried weight. */
  confidence: number;
  /** Plain-language summary handed to the generation LLM. */
  summary: string;
  /** Fact keys still needed to resolve an indeterminate verdict. */
  missingFacts: string[];
  /** Conditions that failed, for direct quotation in the answer. */
  blockers: string[];
  /** Conditions that passed. */
  met: string[];
  /** Best available score decision, if any. */
  score: { value: number; band: string } | null;
  /** Category chosen by the Choice model, if it did not abstain. */
  category: string | null;
  decisionCount: number;
  failures: string[];
}

export function combineDecisions(decisions: Decision[]): CombinedResult {
  const failures = decisions.filter(isFailed).map((d) => `${d.taskId}: ${d.failedWith}`);

  const booleans = decisions.filter(isBoolean);
  const scores = decisions.filter(isScore);
  const choices = decisions.filter(isChoice);

  const missingFacts = new Set<string>();
  const blockers: string[] = [];
  const met: string[] = [];

  let anyFalse = false;
  let anyUnknown = false;

  for (const decision of booleans) {
    if (decision.value === "false") anyFalse = true;
    if (decision.value === "unknown") anyUnknown = true;
    for (const fact of decision.missingFacts) missingFacts.add(fact);
    for (const condition of decision.failed) blockers.push(condition.label);
    for (const condition of decision.satisfied) met.push(condition.label);
  }

  const verdict: OverallVerdict =
    booleans.length === 0 ? "informational"
    : anyFalse ? "not_met"
    : anyUnknown ? "indeterminate"
    : "met";

  // Pick the score decision with the most signal behind it.
  const bestScore = [...scores].sort((a, b) => b.confidence - a.confidence)[0];
  const score = bestScore ? { value: bestScore.value, band: bestScore.band } : null;

  const chosen = choices.find((c) => !c.abstained);
  const category = chosen?.value ?? null;

  // Aggregate confidence: weight each decision by how much it influenced the
  // verdict. Booleans dominate when they decided it; otherwise fall back to
  // the mean of whatever we have.
  const weighted: Array<[number, number]> = [];
  for (const decision of booleans) weighted.push([decision.confidence, 3]);
  for (const decision of scores) weighted.push([decision.confidence, 1]);
  for (const decision of choices) weighted.push([decision.confidence, 1]);
  const weightSum = weighted.reduce((s, [, w]) => s + w, 0);
  const confidence =
    weightSum === 0
      ? 0
      : Number((weighted.reduce((s, [c, w]) => s + c * w, 0) / weightSum).toFixed(3));

  return {
    verdict,
    confidence,
    summary: summarise({ verdict, blockers, met, missingFacts: [...missingFacts], score, category, failures }),
    missingFacts: [...missingFacts],
    blockers: dedupe(blockers),
    met: dedupe(met),
    score,
    category,
    decisionCount: decisions.length,
    failures,
  };
}

function dedupe(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

function summarise(input: {
  verdict: OverallVerdict;
  blockers: string[];
  met: string[];
  missingFacts: string[];
  score: { value: number; band: string } | null;
  category: string | null;
  failures: string[];
}): string {
  const lines: string[] = [];

  if (input.category) {
    lines.push(`Applicable policy category: ${input.category.replace(/_/g, " ")}`);
  }

  switch (input.verdict) {
    case "met":
      lines.push("Overall structured outcome: ALL REQUIREMENTS MET");
      if (input.met.length > 0) {
        lines.push("Conditions satisfied:");
        for (const m of dedupe(input.met)) lines.push(`  - ${m}`);
      }
      break;

    case "not_met":
      lines.push("Overall structured outcome: REQUIREMENTS NOT MET");
      if (input.blockers.length > 0) {
        lines.push("Conditions that failed (these are the reasons):");
        for (const b of dedupe(input.blockers)) lines.push(`  - ${b}`);
      }
      if (input.met.length > 0) {
        lines.push("Conditions that were satisfied:");
        for (const m of dedupe(input.met)) lines.push(`  - ${m}`);
      }
      break;

    case "indeterminate":
      lines.push("Overall structured outcome: CANNOT BE DETERMINED YET");
      if (input.missingFacts.length > 0) {
        lines.push("Information still required from the visitor:");
        for (const f of input.missingFacts) lines.push(`  - ${f.replace(/_/g, " ")}`);
      }
      if (input.met.length > 0) {
        lines.push("Conditions already satisfied:");
        for (const m of dedupe(input.met)) lines.push(`  - ${m}`);
      }
      break;

    case "informational":
      if (input.score) lines.push("Overall structured outcome: INFORMATIONAL (no eligibility test required)");
      break;
  }

  if (input.score) {
    lines.push(`Policy support score: ${input.score.value}/100 (${input.score.band})`);
  }
  if (input.failures.length > 0) {
    lines.push(`Note: ${input.failures.length} decision model(s) failed and were excluded.`);
  }

  return lines.join("\n");
}

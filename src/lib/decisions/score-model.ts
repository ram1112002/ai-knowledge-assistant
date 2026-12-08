/**
 * System 1 model #4 — SCORE.
 *
 * Answers "how strongly do the documents support this outcome?" on a 0..100
 * scale with an interpretable band. This is the model that lets the assistant
 * say "you look like a strong candidate" rather than only yes/no, and it is
 * also what the pipeline uses to decide whether an answer is worth giving at
 * all or should be routed to a human.
 *
 * Implementation: a transparent weighted linear model over four observable
 * components. Weights are explicit constants, each component is reported with
 * its raw value and its contribution, so any score can be read back and
 * explained — which is exactly what an LLM-produced "7/10" cannot give you.
 *
 *   retrievalStrength   0.30   how well the knowledge base covers the question
 *   ruleSatisfaction    0.40   share of decided conditions that passed
 *   evidenceAgreement   0.20   how many independent passages/rules concur
 *   factCompleteness    0.10   share of required facts the visitor supplied
 */
import { config } from "@/lib/config";
import type { DecisionProvenance, ScoreDecision } from "@/lib/decisions/types";

export interface ScoreComponentInput {
  /** 0..1 — retrieval coverage for this question. */
  retrievalStrength: number;
  /** 0..1 — satisfied / (satisfied + failed) across the relevant rules. */
  ruleSatisfaction: number;
  /** Number of distinct supporting passages or rules. */
  supportingSources: number;
  /** 0..1 — supplied required facts / total required facts. */
  factCompleteness: number;
  /** True when a dispositive condition failed — caps the score hard. */
  hasBlockingFailure: boolean;
}

export interface ScoreModelInput {
  taskId: string;
  question: string;
  components: ScoreComponentInput;
  provenance?: DecisionProvenance[];
}

const WEIGHTS = {
  retrievalStrength: 0.30,
  ruleSatisfaction: 0.40,
  evidenceAgreement: 0.20,
  factCompleteness: 0.10,
} as const;

/** Diminishing-returns mapping from a source count to 0..1. */
function agreementFrom(sources: number): number {
  if (sources <= 0) return 0;
  // 1 source -> 0.45, 2 -> 0.65, 3 -> 0.77, 5 -> 0.89, 8+ -> ~1
  return Math.min(1, Math.log(1 + sources) / Math.log(9));
}

function bandFor(score: number): ScoreDecision["band"] {
  const { strong, moderate, weak } = config.decisions.scoreBands;
  if (score >= strong) return "strong";
  if (score >= moderate) return "moderate";
  if (score >= weak) return "weak";
  return "unsupported";
}

export function runScoreDecision(input: ScoreModelInput): ScoreDecision {
  const started = performance.now();
  const c = input.components;

  const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

  const raws = {
    retrievalStrength: clamp01(c.retrievalStrength),
    ruleSatisfaction: clamp01(c.ruleSatisfaction),
    evidenceAgreement: agreementFrom(c.supportingSources),
    factCompleteness: clamp01(c.factCompleteness),
  };

  const components = (Object.keys(WEIGHTS) as Array<keyof typeof WEIGHTS>).map((name) => ({
    name,
    weight: WEIGHTS[name],
    raw: Number(raws[name].toFixed(4)),
    contribution: Number((WEIGHTS[name] * raws[name] * 100).toFixed(2)),
  }));

  let value = components.reduce((sum, comp) => sum + comp.contribution, 0);

  // A failed dispositive requirement caps the score: no amount of retrieval
  // strength should read as "strong support" when a hard condition is unmet.
  if (c.hasBlockingFailure) value = Math.min(value, 24);

  value = Number(Math.max(0, Math.min(100, value)).toFixed(1));
  const band = bandFor(value);

  // Confidence in the score itself depends on how much real signal fed it.
  const signal = (raws.retrievalStrength + raws.evidenceAgreement + raws.factCompleteness) / 3;
  const confidence = Number(Math.max(0.1, Math.min(0.95, 0.35 + 0.6 * signal)).toFixed(3));

  const top = [...components].sort((a, b) => b.contribution - a.contribution)[0];

  return {
    kind: "score",
    taskId: input.taskId,
    question: input.question,
    value,
    band,
    components,
    confidence,
    explanation:
      `Support score ${value}/100 (${band})` +
      (c.hasBlockingFailure ? ", capped because a required condition is not met" : "") +
      (top ? `; largest contributor: ${camelToWords(top.name)} (${top.contribution}).` : "."),
    model: "score-model/weighted-linear-v1",
    elapsedMs: Number((performance.now() - started).toFixed(3)),
    provenance: input.provenance ?? [],
  };
}

function camelToWords(s: string): string {
  return s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

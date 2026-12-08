/**
 * System 1 decision layer — shared types.
 *
 * "System 1" here means fast, deterministic, bounded judgement: a function with
 * a declared input contract, a declared output type, sub-millisecond latency,
 * no network call and no language model. Every model in this directory is a
 * pure function of its inputs, which makes the whole decision layer
 * unit-testable and reproducible.
 */

export type DecisionKind = "boolean" | "choice" | "score" | "classification";

/** Tri-state: a condition can be true, false, or undeterminable from the facts. */
export type Trivalent = "true" | "false" | "unknown";

export interface DecisionProvenance {
  ruleId?: string;
  ruleName?: string;
  documentId?: string | null;
  filename?: string;
  page?: number | null;
  quote?: string;
}

export interface ConditionOutcome {
  fact: string;
  op: string;
  expected: unknown;
  actual: unknown;
  result: Trivalent;
  label: string;
}

interface BaseDecision {
  /** Task id from the decomposition step. */
  taskId: string;
  question: string;
  /** 0..1 — how much the model trusts its own output. */
  confidence: number;
  /** Plain-language explanation, safe to surface to a visitor. */
  explanation: string;
  /** Which model produced this, for the trace. */
  model: string;
  elapsedMs: number;
  provenance: DecisionProvenance[];
}

export interface BooleanDecision extends BaseDecision {
  kind: "boolean";
  value: Trivalent;
  satisfied: ConditionOutcome[];
  failed: ConditionOutcome[];
  unknown: ConditionOutcome[];
  /** Fact keys the rules needed but the visitor never supplied. */
  missingFacts: string[];
}

export interface ChoiceDecision extends BaseDecision {
  kind: "choice";
  /** null when no option clears the margin threshold (deliberate abstention). */
  value: string | null;
  ranked: Array<{ option: string; score: number }>;
  margin: number;
  abstained: boolean;
}

export interface ScoreDecision extends BaseDecision {
  kind: "score";
  /** 0..100 */
  value: number;
  band: "strong" | "moderate" | "weak" | "unsupported";
  components: Array<{ name: string; weight: number; raw: number; contribution: number }>;
}

export interface ClassificationDecision extends BaseDecision {
  kind: "classification";
  value: string;
  scores: Array<{ label: string; score: number }>;
}

export interface FailedDecision extends BaseDecision {
  kind: DecisionKind;
  value: null;
  failedWith: string;
}

export type Decision =
  | BooleanDecision
  | ChoiceDecision
  | ScoreDecision
  | ClassificationDecision
  | FailedDecision;

export function isFailed(d: Decision): d is FailedDecision {
  return "failedWith" in d;
}

/**
 * Narrowing helpers.
 *
 * `FailedDecision` keeps the `kind` of the task it was trying to perform, so a
 * bare `d.kind === "boolean"` check cannot distinguish a real BooleanDecision
 * from a boolean task that threw. These predicates check both.
 */
export function isBoolean(d: Decision): d is BooleanDecision {
  return d.kind === "boolean" && !isFailed(d);
}

export function isChoice(d: Decision): d is ChoiceDecision {
  return d.kind === "choice" && !isFailed(d);
}

export function isScore(d: Decision): d is ScoreDecision {
  return d.kind === "score" && !isFailed(d);
}

export function isClassification(d: Decision): d is ClassificationDecision {
  return d.kind === "classification" && !isFailed(d);
}

/** The facts a decision model is allowed to read. */
export type FactBag = Record<string, string | number | boolean>;

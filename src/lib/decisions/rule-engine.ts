/**
 * Deterministic rule evaluator — the Boolean System 1 model's core.
 *
 * Rules are typed JSON (produced once at ingest time, see llm/prompts.ts) and
 * evaluated here with plain arithmetic and comparisons. No language model is
 * involved at question time: given the same facts, this returns the same answer
 * every time, in microseconds, with a full per-condition audit trail.
 *
 * Tri-state logic matters. A condition whose fact the visitor never supplied is
 * `unknown`, not `false` — "you are not eligible" and "I cannot tell yet
 * because you have not told me your GPA" are different answers, and conflating
 * them is how an assistant ends up confidently wrong.
 */
import { z } from "zod";
import type { ConditionOutcome, FactBag, Trivalent } from "@/lib/decisions/types";

export const ConditionSchema = z.object({
  fact: z.string().min(1),
  op: z.enum([
    "eq", "neq", "gte", "gt", "lte", "lt",
    "in", "not_in", "is_true", "is_false", "between",
  ]),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))])
    .optional(),
  label: z.string().default(""),
});
export type Condition = z.infer<typeof ConditionSchema>;

export const RuleDefinitionSchema = z.object({
  combinator: z.enum(["all", "any", "atLeast"]).default("all"),
  threshold: z.number().int().nonnegative().optional(),
  conditions: z.array(ConditionSchema).min(1),
});
export type RuleDefinition = z.infer<typeof RuleDefinitionSchema>;

export interface RuleEvaluation {
  result: Trivalent;
  satisfied: ConditionOutcome[];
  failed: ConditionOutcome[];
  unknown: ConditionOutcome[];
  missingFacts: string[];
  /** satisfied / (satisfied + failed) — feeds the Score model. */
  satisfactionRatio: number;
}

function describe(condition: Condition): string {
  if (condition.label) return condition.label;
  const human: Record<Condition["op"], string> = {
    eq: "equals", neq: "does not equal", gte: "is at least", gt: "is greater than",
    lte: "is at most", lt: "is less than", in: "is one of", not_in: "is not one of",
    is_true: "is true", is_false: "is false", between: "is between",
  };
  const subject = condition.fact.replace(/_/g, " ");
  const value = Array.isArray(condition.value) ? condition.value.join(" / ") : condition.value;
  if (condition.op === "is_true" || condition.op === "is_false") {
    return `${subject} ${human[condition.op]}`;
  }
  return `${subject} ${human[condition.op]} ${String(value)}`;
}

/** Coerces a stated fact into the type the operator needs. */
function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const n = Number.parseFloat(value.replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    if (/^(true|yes|y|1)$/i.test(value.trim())) return true;
    if (/^(false|no|n|0)$/i.test(value.trim())) return false;
  }
  return null;
}

function normaliseText(value: unknown): string {
  return String(value).trim().toLowerCase();
}

export function evaluateCondition(condition: Condition, facts: FactBag): ConditionOutcome {
  const present = Object.hasOwn(facts, condition.fact);
  const actual = present ? facts[condition.fact] : undefined;

  const outcome = (result: Trivalent): ConditionOutcome => ({
    fact: condition.fact,
    op: condition.op,
    expected: condition.value ?? null,
    actual: actual ?? null,
    result,
    label: describe(condition),
  });

  if (!present || actual === undefined || actual === "") return outcome("unknown");

  switch (condition.op) {
    case "is_true": {
      const b = asBoolean(actual);
      return outcome(b === null ? "unknown" : b ? "true" : "false");
    }
    case "is_false": {
      const b = asBoolean(actual);
      return outcome(b === null ? "unknown" : b ? "false" : "true");
    }
    case "eq":
    case "neq": {
      // Compare numerically when both sides look numeric, else case-insensitively.
      const an = asNumber(actual);
      const en = asNumber(condition.value);
      let equal: boolean;
      if (an !== null && en !== null && typeof condition.value !== "string") {
        equal = an === en;
      } else if (typeof condition.value === "boolean") {
        const ab = asBoolean(actual);
        if (ab === null) return outcome("unknown");
        equal = ab === condition.value;
      } else {
        equal = normaliseText(actual) === normaliseText(condition.value);
      }
      const matches = condition.op === "eq" ? equal : !equal;
      return outcome(matches ? "true" : "false");
    }
    case "gte":
    case "gt":
    case "lte":
    case "lt": {
      const an = asNumber(actual);
      const en = asNumber(condition.value);
      if (an === null || en === null) return outcome("unknown");
      const ok =
        condition.op === "gte" ? an >= en :
        condition.op === "gt"  ? an >  en :
        condition.op === "lte" ? an <= en :
                                 an <  en;
      return outcome(ok ? "true" : "false");
    }
    case "between": {
      if (!Array.isArray(condition.value) || condition.value.length < 2) return outcome("unknown");
      const an = asNumber(actual);
      const lo = asNumber(condition.value[0]);
      const hi = asNumber(condition.value[1]);
      if (an === null || lo === null || hi === null) return outcome("unknown");
      return outcome(an >= Math.min(lo, hi) && an <= Math.max(lo, hi) ? "true" : "false");
    }
    case "in":
    case "not_in": {
      if (!Array.isArray(condition.value)) return outcome("unknown");
      const needle = normaliseText(actual);
      const found = condition.value.some((v) => normaliseText(v) === needle);
      const ok = condition.op === "in" ? found : !found;
      return outcome(ok ? "true" : "false");
    }
    default:
      return outcome("unknown");
  }
}

/**
 * Evaluates a rule under tri-state logic.
 *
 *   all     : any false -> false; else any unknown -> unknown; else true
 *   any     : any true  -> true;  else any unknown -> unknown; else false
 *   atLeast : true once `threshold` conditions hold; false only when even
 *             counting every unknown as true cannot reach the threshold
 */
export function evaluateRule(definition: RuleDefinition, facts: FactBag): RuleEvaluation {
  const outcomes = definition.conditions.map((c) => evaluateCondition(c, facts));

  const satisfied = outcomes.filter((o) => o.result === "true");
  const failed = outcomes.filter((o) => o.result === "false");
  const unknown = outcomes.filter((o) => o.result === "unknown");

  let result: Trivalent;
  switch (definition.combinator) {
    case "any":
      result = satisfied.length > 0 ? "true" : unknown.length > 0 ? "unknown" : "false";
      break;
    case "atLeast": {
      const threshold = definition.threshold ?? 1;
      if (satisfied.length >= threshold) result = "true";
      else if (satisfied.length + unknown.length < threshold) result = "false";
      else result = "unknown";
      break;
    }
    case "all":
    default:
      result = failed.length > 0 ? "false" : unknown.length > 0 ? "unknown" : "true";
      break;
  }

  const decided = satisfied.length + failed.length;

  return {
    result,
    satisfied,
    failed,
    unknown,
    missingFacts: [...new Set(unknown.map((o) => o.fact))],
    satisfactionRatio: decided === 0 ? 0 : satisfied.length / decided,
  };
}

/** Parses a stored rule definition, throwing a readable error if malformed. */
export function parseRuleDefinition(json: string): RuleDefinition {
  const parsed = RuleDefinitionSchema.safeParse(JSON.parse(json));
  if (!parsed.success) {
    throw new Error(`invalid rule definition: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  return parsed.data;
}

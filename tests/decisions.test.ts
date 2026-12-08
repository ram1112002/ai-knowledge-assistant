/**
 * SYSTEM 1 DECISION MODELS.
 *
 * Every model here is a pure function, which is the point: these tests pin the
 * exact decision behaviour with no database, no network and no language model.
 */
import { describe, expect, it } from "vitest";
import {
  evaluateCondition,
  evaluateRule,
  parseRuleDefinition,
  type RuleDefinition,
} from "@/lib/decisions/rule-engine";
import { runBooleanDecision } from "@/lib/decisions/boolean-model";
import { runChoiceDecision } from "@/lib/decisions/choice-model";
import { runScoreDecision } from "@/lib/decisions/score-model";
import { classifyQuestion, runClassificationDecision } from "@/lib/decisions/classification-model";
import { combineDecisions } from "@/lib/decisions/combiner";
import type { DecisionRuleRow } from "@/lib/db/types";
import type { Decision } from "@/lib/decisions/types";

// -----------------------------------------------------------------------------
// Rule engine
// -----------------------------------------------------------------------------

describe("rule engine — conditions", () => {
  it("evaluates numeric comparisons", () => {
    const c = { fact: "gpa", op: "gte", value: 3.5, label: "" } as const;
    expect(evaluateCondition(c, { gpa: 3.8 }).result).toBe("true");
    expect(evaluateCondition(c, { gpa: 3.5 }).result).toBe("true");
    expect(evaluateCondition(c, { gpa: 3.49 }).result).toBe("false");
  });

  it("evaluates strict comparisons distinctly from inclusive ones", () => {
    expect(evaluateCondition({ fact: "n", op: "gt", value: 7, label: "" }, { n: 7 }).result).toBe("false");
    expect(evaluateCondition({ fact: "n", op: "gte", value: 7, label: "" }, { n: 7 }).result).toBe("true");
    expect(evaluateCondition({ fact: "n", op: "lt", value: 7, label: "" }, { n: 7 }).result).toBe("false");
    expect(evaluateCondition({ fact: "n", op: "lte", value: 7, label: "" }, { n: 7 }).result).toBe("true");
  });

  it("evaluates booleans, including is_false", () => {
    const isTrue = { fact: "flag", op: "is_true", label: "" } as const;
    const isFalse = { fact: "flag", op: "is_false", label: "" } as const;

    expect(evaluateCondition(isTrue, { flag: true }).result).toBe("true");
    expect(evaluateCondition(isTrue, { flag: false }).result).toBe("false");
    expect(evaluateCondition(isFalse, { flag: false }).result).toBe("true");
    expect(evaluateCondition(isFalse, { flag: true }).result).toBe("false");
  });

  it("coerces string and numeric representations of booleans", () => {
    const c = { fact: "flag", op: "is_true", label: "" } as const;
    expect(evaluateCondition(c, { flag: "yes" }).result).toBe("true");
    expect(evaluateCondition(c, { flag: "no" }).result).toBe("false");
    expect(evaluateCondition(c, { flag: 1 }).result).toBe("true");
    expect(evaluateCondition(c, { flag: 0 }).result).toBe("false");
  });

  it("evaluates between, in and not_in", () => {
    expect(
      evaluateCondition({ fact: "n", op: "between", value: [10, 20], label: "" }, { n: 15 }).result,
    ).toBe("true");
    expect(
      evaluateCondition({ fact: "n", op: "between", value: [10, 20], label: "" }, { n: 25 }).result,
    ).toBe("false");
    expect(
      evaluateCondition({ fact: "tier", op: "in", value: ["gold", "silver"], label: "" }, { tier: "Gold" }).result,
    ).toBe("true");
    expect(
      evaluateCondition({ fact: "tier", op: "not_in", value: ["gold"], label: "" }, { tier: "bronze" }).result,
    ).toBe("true");
  });

  it("returns unknown — never false — for a missing fact", () => {
    const outcome = evaluateCondition({ fact: "gpa", op: "gte", value: 3.5, label: "" }, {});
    expect(outcome.result).toBe("unknown");
    expect(outcome.actual).toBeNull();
  });

  it("returns unknown for an empty-string fact", () => {
    expect(
      evaluateCondition({ fact: "gpa", op: "gte", value: 3.5, label: "" }, { gpa: "" }).result,
    ).toBe("unknown");
  });

  it("returns unknown when a value cannot be coerced to a number", () => {
    expect(
      evaluateCondition({ fact: "gpa", op: "gte", value: 3.5, label: "" }, { gpa: "not a number" }).result,
    ).toBe("unknown");
  });
});

describe("rule engine — tri-state combinators", () => {
  const conditions = [
    { fact: "a", op: "is_true" as const, label: "a" },
    { fact: "b", op: "is_true" as const, label: "b" },
    { fact: "c", op: "is_true" as const, label: "c" },
  ];

  it("'all': one false makes the whole rule false even with unknowns present", () => {
    const definition: RuleDefinition = { combinator: "all", conditions };
    expect(evaluateRule(definition, { a: true, b: false }).result).toBe("false");
  });

  it("'all': unknowns alone make it unknown, not false", () => {
    const definition: RuleDefinition = { combinator: "all", conditions };
    const result = evaluateRule(definition, { a: true });
    expect(result.result).toBe("unknown");
    expect(result.missingFacts).toEqual(["b", "c"]);
  });

  it("'all': every condition true makes it true", () => {
    const definition: RuleDefinition = { combinator: "all", conditions };
    expect(evaluateRule(definition, { a: true, b: true, c: true }).result).toBe("true");
  });

  it("'any': one true is enough", () => {
    const definition: RuleDefinition = { combinator: "any", conditions };
    expect(evaluateRule(definition, { a: true, b: false }).result).toBe("true");
  });

  it("'any': all false is false; unknown remains unknown", () => {
    const definition: RuleDefinition = { combinator: "any", conditions };
    expect(evaluateRule(definition, { a: false, b: false, c: false }).result).toBe("false");
    expect(evaluateRule(definition, { a: false }).result).toBe("unknown");
  });

  it("'atLeast': true once the threshold is reached", () => {
    const definition: RuleDefinition = { combinator: "atLeast", threshold: 2, conditions };
    expect(evaluateRule(definition, { a: true, b: true, c: false }).result).toBe("true");
  });

  it("'atLeast': false only when the threshold is unreachable", () => {
    const definition: RuleDefinition = { combinator: "atLeast", threshold: 2, conditions };
    // Two definite failures leave only one possible pass — unreachable.
    expect(evaluateRule(definition, { a: false, b: false }).result).toBe("false");
    // One failure still leaves two unknowns — reachable, so unknown.
    expect(evaluateRule(definition, { a: false }).result).toBe("unknown");
  });

  it("reports the satisfaction ratio over DECIDED conditions only", () => {
    const definition: RuleDefinition = { combinator: "all", conditions };
    const result = evaluateRule(definition, { a: true, b: false });
    // 1 satisfied, 1 failed, 1 unknown -> 1/2
    expect(result.satisfactionRatio).toBe(0.5);
  });

  it("rejects a malformed definition with a readable error", () => {
    expect(() => parseRuleDefinition('{"conditions":[]}')).toThrow();
    expect(() => parseRuleDefinition("not json")).toThrow();
  });
});

// -----------------------------------------------------------------------------
// Boolean model
// -----------------------------------------------------------------------------

function ruleRow(
  id: string,
  category: string,
  definition: unknown,
  overrides: Partial<DecisionRuleRow> = {},
): DecisionRuleRow {
  return {
    id,
    org_id: "org_test",
    document_id: "doc_test",
    name: id,
    category,
    decision_type: "boolean",
    definition: JSON.stringify(definition),
    weight: 1,
    source_page: 2,
    source_quote: "quoted clause",
    enabled: 1,
    created_at: "2026-01-01",
    ...overrides,
  };
}

const MERIT_RULES = [
  ruleRow("gpa", "merit", {
    combinator: "all",
    conditions: [{ fact: "gpa", op: "gte", value: 3.5, label: "GPA at least 3.5" }],
  }),
  ruleRow("year", "merit", {
    combinator: "all",
    conditions: [{ fact: "year_of_study", op: "gte", value: 2, label: "Second year or later" }],
  }),
  ruleRow("no_sports", "merit", {
    combinator: "all",
    conditions: [
      { fact: "has_sports_scholarship", op: "is_false", label: "No existing sports scholarship" },
    ],
  }),
];

describe("boolean model", () => {
  const names = new Map([["doc_test", "Scholarship_Rules.pdf"]]);

  it("returns true and cites its rules when every condition holds", () => {
    const decision = runBooleanDecision({
      taskId: "t",
      question: "eligible?",
      rules: MERIT_RULES,
      facts: { gpa: 3.8, year_of_study: 2, has_sports_scholarship: false },
      documentNames: names,
    });

    expect(decision.value).toBe("true");
    expect(decision.failed).toHaveLength(0);
    expect(decision.satisfied).toHaveLength(3);
    expect(decision.confidence).toBeGreaterThan(0.9);
    expect(decision.provenance[0]?.filename).toBe("Scholarship_Rules.pdf");
    expect(decision.provenance[0]?.page).toBe(2);
  });

  it("a single failed condition is dispositive and is named", () => {
    const decision = runBooleanDecision({
      taskId: "t",
      question: "eligible?",
      rules: MERIT_RULES,
      facts: { gpa: 3.8, year_of_study: 2, has_sports_scholarship: true },
      documentNames: names,
    });

    expect(decision.value).toBe("false");
    expect(decision.failed.map((f) => f.label)).toContain("No existing sports scholarship");
    // The conditions that did pass are still reported, for the explanation.
    expect(decision.satisfied).toHaveLength(2);
    expect(decision.confidence).toBeGreaterThan(0.75);
  });

  it("missing facts yield unknown and are listed", () => {
    const decision = runBooleanDecision({
      taskId: "t",
      question: "eligible?",
      rules: MERIT_RULES,
      facts: { gpa: 3.8 },
      documentNames: names,
    });

    expect(decision.value).toBe("unknown");
    expect(decision.missingFacts.sort()).toEqual(["has_sports_scholarship", "year_of_study"]);
    expect(decision.confidence).toBeLessThan(0.5);
  });

  it("a definite failure beats unknowns", () => {
    const decision = runBooleanDecision({
      taskId: "t",
      question: "eligible?",
      rules: MERIT_RULES,
      facts: { gpa: 2.0 },
      documentNames: names,
    });
    expect(decision.value).toBe("false");
  });

  it("is unknown — not true — when no rules are configured", () => {
    const decision = runBooleanDecision({
      taskId: "t",
      question: "eligible?",
      rules: [],
      facts: { gpa: 4.0 },
      documentNames: names,
    });

    expect(decision.value).toBe("unknown");
    expect(decision.confidence).toBe(0);
  });

  it("skips a malformed rule rather than failing the whole decision", () => {
    const broken = ruleRow("broken", "merit", { nope: true });
    const decision = runBooleanDecision({
      taskId: "t",
      question: "eligible?",
      rules: [...MERIT_RULES, broken],
      facts: { gpa: 3.8, year_of_study: 3, has_sports_scholarship: false },
      documentNames: names,
    });

    expect(decision.value).toBe("true");
    expect(decision.explanation).toMatch(/could not be parsed/);
  });

  it("is deterministic across runs", () => {
    const facts = { gpa: 3.6, year_of_study: 2, has_sports_scholarship: false };
    const a = runBooleanDecision({ taskId: "t", question: "q", rules: MERIT_RULES, facts, documentNames: names });
    const b = runBooleanDecision({ taskId: "t", question: "q", rules: MERIT_RULES, facts, documentNames: names });

    expect(a.value).toBe(b.value);
    expect(a.confidence).toBe(b.confidence);
    expect(a.satisfied.map((s) => s.label)).toEqual(b.satisfied.map((s) => s.label));
  });
});

// -----------------------------------------------------------------------------
// Choice model
// -----------------------------------------------------------------------------

describe("choice model", () => {
  const options = [
    {
      id: "merit_scholarship",
      label: "merit scholarship",
      corpus: ["Merit Scholarship requires a cumulative GPA of at least 3.5 and second year standing"],
    },
    {
      id: "hardship_bursary",
      label: "hardship bursary",
      corpus: ["Hardship Bursary is assessed on household income and documented financial need"],
    },
    {
      id: "placement_programme",
      label: "placement programme",
      corpus: ["Placement Programme applications close in November for summer placements"],
    },
  ];

  it("selects the option whose vocabulary matches the question", () => {
    const decision = runChoiceDecision({
      taskId: "t",
      question: "which policy?",
      queryText: "am I eligible for the merit scholarship with my GPA",
      options,
    });

    expect(decision.value).toBe("merit_scholarship");
    expect(decision.abstained).toBe(false);
    expect(decision.ranked[0]?.option).toBe("merit_scholarship");
  });

  it("selects a different option for a different question", () => {
    const decision = runChoiceDecision({
      taskId: "t",
      question: "which policy?",
      queryText: "my household income is low and I need financial help",
      options,
    });
    expect(decision.value).toBe("hardship_bursary");
  });

  it("abstains rather than guessing when nothing matches", () => {
    const decision = runChoiceDecision({
      taskId: "t",
      question: "which policy?",
      queryText: "zebra xylophone quasar",
      options,
    });

    expect(decision.value).toBeNull();
    expect(decision.abstained).toBe(true);
    expect(decision.confidence).toBeLessThan(0.3);
  });

  it("abstains when there are no options at all", () => {
    const decision = runChoiceDecision({
      taskId: "t",
      question: "which policy?",
      queryText: "anything",
      options: [],
    });
    expect(decision.value).toBeNull();
    expect(decision.abstained).toBe(true);
  });

  it("reports a margin that reflects how clear the win was", () => {
    const clear = runChoiceDecision({
      taskId: "t",
      question: "q",
      queryText: "hardship bursary household income financial need",
      options,
    });
    expect(clear.margin).toBeGreaterThan(0);
    expect(clear.ranked.length).toBeGreaterThan(1);
  });
});

// -----------------------------------------------------------------------------
// Score model
// -----------------------------------------------------------------------------

describe("score model", () => {
  it("scores strongly when every component is strong", () => {
    const decision = runScoreDecision({
      taskId: "t",
      question: "how strongly supported?",
      components: {
        retrievalStrength: 0.95,
        ruleSatisfaction: 1,
        supportingSources: 8,
        factCompleteness: 1,
        hasBlockingFailure: false,
      },
    });

    expect(decision.value).toBeGreaterThanOrEqual(90);
    expect(decision.band).toBe("strong");
  });

  it("scores as unsupported when nothing backs it", () => {
    const decision = runScoreDecision({
      taskId: "t",
      question: "q",
      components: {
        retrievalStrength: 0,
        ruleSatisfaction: 0,
        supportingSources: 0,
        factCompleteness: 0,
        hasBlockingFailure: false,
      },
    });

    expect(decision.value).toBe(0);
    expect(decision.band).toBe("unsupported");
  });

  it("caps the score when a hard requirement fails, however strong the evidence", () => {
    const decision = runScoreDecision({
      taskId: "t",
      question: "q",
      components: {
        retrievalStrength: 1,
        ruleSatisfaction: 0.9,
        supportingSources: 10,
        factCompleteness: 1,
        hasBlockingFailure: true,
      },
    });

    expect(decision.value).toBeLessThanOrEqual(24);
    expect(decision.explanation).toMatch(/capped/);
  });

  it("reports every component with its contribution, so the score is explainable", () => {
    const decision = runScoreDecision({
      taskId: "t",
      question: "q",
      components: {
        retrievalStrength: 0.5,
        ruleSatisfaction: 0.5,
        supportingSources: 3,
        factCompleteness: 0.5,
        hasBlockingFailure: false,
      },
    });

    expect(decision.components.map((c) => c.name).sort()).toEqual([
      "evidenceAgreement",
      "factCompleteness",
      "retrievalStrength",
      "ruleSatisfaction",
    ]);

    const summed = decision.components.reduce((s, c) => s + c.contribution, 0);
    expect(Math.abs(summed - decision.value)).toBeLessThan(0.2);
  });

  it("clamps nonsense inputs instead of producing a nonsense score", () => {
    const decision = runScoreDecision({
      taskId: "t",
      question: "q",
      components: {
        retrievalStrength: 99,
        ruleSatisfaction: -5,
        supportingSources: -3,
        factCompleteness: Number.NaN,
        hasBlockingFailure: false,
      },
    });

    expect(decision.value).toBeGreaterThanOrEqual(0);
    expect(decision.value).toBeLessThanOrEqual(100);
  });
});

// -----------------------------------------------------------------------------
// Classification model
// -----------------------------------------------------------------------------

describe("classification model", () => {
  const cases: Array<[string, string]> = [
    ["Am I eligible for the merit scholarship with a 3.8 GPA?", "eligibility"],
    ["Do I qualify for a refund if I return it after 40 days?", "eligibility"],
    ["How do I appeal a grade?", "procedural"],
    ["What is the process to raise a claim?", "procedural"],
    ["What is the difference between Express and Standard shipping?", "comparison"],
    ["Standard versus Same-Day: which is faster?", "comparison"],
    ["What is the refund policy?", "policy"],
    ["When is the application deadline?", "direct_information"],
    ["How much does Express shipping cost?", "direct_information"],
    ["Who won the football match last night?", "out_of_scope"],
    ["What is the weather tomorrow?", "out_of_scope"],
    ["Are you an AI?", "out_of_scope"],
    ["hello", "out_of_scope"],
  ];

  for (const [question, expected] of cases) {
    it(`classifies "${question.slice(0, 44)}" as ${expected}`, () => {
      expect(classifyQuestion(question).label).toBe(expected);
    });
  }

  it("produces a calibrated probability distribution", () => {
    const result = classifyQuestion("Am I eligible for the merit scholarship?");
    const total = result.scores.reduce((s, x) => s + x.score, 0);

    expect(Math.abs(total - 1)).toBeLessThan(0.01);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
    expect(result.scores).toHaveLength(6);
  });

  it("reports which features fired, so a classification can be audited", () => {
    const result = classifyQuestion("Am I eligible given my 3.8 GPA and second-year standing?");
    expect(result.firedFeatures).toContain("first_person_eligibility");
    expect(result.firedFeatures).toContain("stated_self_facts");
  });

  it("is deterministic and fast", () => {
    const q = "Am I eligible for the merit scholarship?";
    expect(classifyQuestion(q)).toEqual(classifyQuestion(q));

    const decision = runClassificationDecision("route", "what kind?", q);
    expect(decision.kind).toBe("classification");
    // Sub-millisecond in practice; 50ms is a generous ceiling for CI noise.
    expect(decision.elapsedMs).toBeLessThan(50);
  });
});

// -----------------------------------------------------------------------------
// Combiner (application logic)
// -----------------------------------------------------------------------------

function boolDecision(value: "true" | "false" | "unknown", extra: Partial<Decision> = {}): Decision {
  return {
    kind: "boolean",
    taskId: `b-${value}`,
    question: "q",
    value,
    satisfied: value === "true" ? [{ fact: "a", op: "is_true", expected: true, actual: true, result: "true", label: "condition A" }] : [],
    failed: value === "false" ? [{ fact: "b", op: "is_true", expected: true, actual: false, result: "false", label: "condition B" }] : [],
    unknown: [],
    missingFacts: value === "unknown" ? ["gpa", "year_of_study"] : [],
    confidence: 0.9,
    explanation: "",
    model: "boolean-model/test",
    elapsedMs: 0.1,
    provenance: [],
    ...extra,
  } as Decision;
}

describe("combiner", () => {
  it("'informational' when there are no boolean decisions", () => {
    const combined = combineDecisions([
      runClassificationDecision("route", "kind?", "What is the refund policy?"),
    ]);
    expect(combined.verdict).toBe("informational");
  });

  it("'met' when every boolean decision is true", () => {
    const combined = combineDecisions([boolDecision("true"), boolDecision("true")]);
    expect(combined.verdict).toBe("met");
    expect(combined.met).toContain("condition A");
  });

  it("'not_met' when any boolean decision is false — a failed requirement is dispositive", () => {
    const combined = combineDecisions([boolDecision("true"), boolDecision("false")]);
    expect(combined.verdict).toBe("not_met");
    expect(combined.blockers).toContain("condition B");
  });

  it("false outranks unknown", () => {
    const combined = combineDecisions([boolDecision("unknown"), boolDecision("false")]);
    expect(combined.verdict).toBe("not_met");
  });

  it("'indeterminate' when unknown but nothing failed, and lists the missing facts", () => {
    const combined = combineDecisions([boolDecision("true"), boolDecision("unknown")]);
    expect(combined.verdict).toBe("indeterminate");
    expect(combined.missingFacts.sort()).toEqual(["gpa", "year_of_study"]);
  });

  it("a score never overrides a boolean verdict", () => {
    const strongScore = runScoreDecision({
      taskId: "s",
      question: "q",
      components: {
        retrievalStrength: 1,
        ruleSatisfaction: 1,
        supportingSources: 9,
        factCompleteness: 1,
        hasBlockingFailure: false,
      },
    });

    const combined = combineDecisions([boolDecision("false"), strongScore]);
    expect(combined.verdict).toBe("not_met");
    expect(combined.score?.value).toBeGreaterThan(80);
  });

  it("excludes a failed model and records the failure", () => {
    const failed = {
      kind: "boolean" as const,
      taskId: "broken",
      question: "q",
      value: null,
      failedWith: "model exploded",
      confidence: 0,
      explanation: "",
      model: "boolean-model",
      elapsedMs: 0,
      provenance: [],
    };

    const combined = combineDecisions([boolDecision("true"), failed as unknown as Decision]);
    expect(combined.verdict).toBe("met");
    expect(combined.failures).toHaveLength(1);
    expect(combined.summary).toMatch(/decision model\(s\) failed/);
  });

  it("surfaces the chosen category when the choice model did not abstain", () => {
    const choice = runChoiceDecision({
      taskId: "c",
      question: "which?",
      queryText: "merit scholarship GPA",
      options: [
        { id: "merit_scholarship", label: "merit scholarship", corpus: ["merit scholarship GPA 3.5"] },
        { id: "hardship_bursary", label: "hardship bursary", corpus: ["household income"] },
      ],
    });

    const combined = combineDecisions([choice, boolDecision("true")]);
    expect(combined.category).toBe("merit_scholarship");
    expect(combined.summary).toMatch(/merit scholarship/);
  });

  it("produces a summary that names the deciding conditions", () => {
    const combined = combineDecisions([boolDecision("false")]);
    expect(combined.summary).toMatch(/REQUIREMENTS NOT MET/);
    expect(combined.summary).toMatch(/condition B/);
  });
});

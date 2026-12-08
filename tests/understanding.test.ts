/**
 * QUESTION UNDERSTANDING AND DECOMPOSITION (offline provider).
 *
 * These are regression tests for routing and fact-extraction behaviour that the
 * end-to-end evaluation set does not pin down, because the evaluation questions
 * use one phrasing each. A visitor will not.
 */
import { describe, expect, it } from "vitest";
import { HeuristicProvider } from "@/lib/llm/heuristic-provider";
import type { Understanding } from "@/lib/llm/types";

const NORTHFIELD_CATEGORIES = [
  "merit_scholarship",
  "sports_scholarship",
  "entrance_award",
  "hardship_bursary",
  "placement_programme",
  "credit_overload",
  "exam_eligibility",
];

const HARBORLINE_CATEGORIES = [
  "free_shipping",
  "same_day_delivery",
  "express_delivery",
  "return_eligibility",
  "damage_claim",
  "hotel_rate",
];

function provider() {
  return new HeuristicProvider();
}

async function understand(
  question: string,
  categories: string[] = NORTHFIELD_CATEGORIES,
): Promise<Understanding> {
  return provider().understand({
    question,
    orgName: "Northfield University",
    availableRuleCategories: categories,
    documentTitles: ["Scholarship_Rules.pdf", "Academic_Policies.pdf"],
  });
}

function booleanCategories(u: Understanding): string[] {
  return u.decisionTasks
    .filter((t) => t.type === "boolean")
    .map((t) => t.ruleCategory)
    .filter(Boolean);
}

function fact(u: Understanding, key: string): string | number | boolean | undefined {
  return u.facts.find((f) => f.key === key)?.value;
}

describe("category routing", () => {
  it("prefers the distinctive word over the shared one", async () => {
    // "merit_scholarship" and "entrance_award" each match exactly one of their
    // two words here. Unweighted overlap ties and the tie is broken by list
    // order, which once sent a merit-award question to the entrance award and
    // reported the first-year condition as the reason for refusal.
    const u = await understand("Can I get the merit award?");
    expect(booleanCategories(u)).toContain("merit_scholarship");
    expect(booleanCategories(u)).not.toContain("entrance_award");
  });

  it("still routes the entrance award correctly", async () => {
    const u = await understand("Am I eligible for the entrance award?");
    expect(booleanCategories(u)).toContain("entrance_award");
    expect(booleanCategories(u)).not.toContain("merit_scholarship");
  });

  it("routes the hardship bursary on a single distinctive word", async () => {
    const u = await understand("Do I qualify for the hardship bursary?");
    expect(booleanCategories(u)).toContain("hardship_bursary");
  });

  it("does not route a stated fact as though it were the question", async () => {
    // "sports scholarship" here is a FACT, not the subject of the question.
    const u = await understand(
      "I have a 3.8 GPA and a sports scholarship — am I eligible for the merit scholarship?",
    );
    expect(booleanCategories(u)).toContain("merit_scholarship");
    expect(booleanCategories(u)).not.toContain("sports_scholarship");
  });

  it("gives each independent ask clause its own decision", async () => {
    const u = await understand(
      "My order was $90, it arrived damaged 12 days ago, and I still have the original packaging. " +
        "Can I return it and claim for the damage?",
      HARBORLINE_CATEGORIES,
    );
    const categories = booleanCategories(u);
    expect(categories).toContain("return_eligibility");
    expect(categories).toContain("damage_claim");
  });
});

describe("fact extraction", () => {
  it("reads GPA and year of study", async () => {
    const u = await understand("I am a second-year student with a 3.8 GPA. Am I eligible?");
    expect(fact(u, "gpa")).toBe(3.8);
    expect(fact(u, "year_of_study")).toBe(2);
  });

  it("reads a held sports scholarship from 'with' phrasing", async () => {
    // The decimal in "3.8" sits between "with" and "sports scholarship"; an
    // earlier pattern stopped at the full stop and missed the fact entirely,
    // which turned a clear "not eligible" into "cannot determine yet".
    const u = await understand(
      "I'm a second-year student with a 3.8 GPA and a sports scholarship - can I get the merit award?",
    );
    expect(fact(u, "has_sports_scholarship")).toBe(true);
  });

  it("reads a held sports scholarship from 'I already have' phrasing", async () => {
    const u = await understand(
      "I am in my second year and I already have a sports scholarship. Am I eligible for the merit scholarship?",
    );
    expect(fact(u, "has_sports_scholarship")).toBe(true);
  });

  it("reads the NEGATIVE without being fooled by the word 'with'", async () => {
    const u = await understand(
      "I am in my third year, full-time, with a 3.6 GPA, 60 credits completed, " +
        "without a sports scholarship and no disciplinary record. Am I eligible for the merit scholarship?",
    );
    expect(fact(u, "has_sports_scholarship")).toBe(false);
    expect(fact(u, "has_disciplinary_record")).toBe(false);
    expect(fact(u, "credits_completed")).toBe(60);
    expect(fact(u, "gpa")).toBe(3.6);
  });

  it("does not treat a comparison as a claim about the visitor", async () => {
    // Mentioning an award is not holding one.
    for (const question of [
      "How does the merit scholarship compare with a sports scholarship?",
      "What is the merit scholarship? I want to compare it with a sports scholarship.",
      "What is the difference between the merit scholarship and the sports scholarship?",
    ]) {
      const u = await understand(question);
      expect(fact(u, "has_sports_scholarship"), question).toBeUndefined();
    }
  });

  it("extracts no facts from an abstract question", async () => {
    // Which facts are *missing* is not knowable here — the understanding stage
    // sees the question, not the rule definitions. It reports what the visitor
    // stated; the tri-state rule engine decides what is still unknown. That
    // split is asserted end-to-end in tests/pipeline.test.ts (question nf-10).
    const u = await understand("Am I eligible for the merit scholarship?");
    expect(u.facts).toHaveLength(0);
    expect(booleanCategories(u)).toContain("merit_scholarship");
  });
});

describe("retrieval queries", () => {
  it("emits alternative phrasings for multi-query retrieval", async () => {
    const u = await understand("Can I get the merit award?");
    expect(u.retrievalQueries.length).toBeGreaterThan(1);
    expect(u.retrievalQueries.some((q) => q.includes("merit"))).toBe(true);
  });
});

describe("the provider makes no network calls", () => {
  it("reports itself as not live and counts its own invocations", async () => {
    const p = provider();
    expect(p.isLive).toBe(false);
    expect(p.usage().calls).toBe(0);
    await p.understand({
      question: "Am I eligible?",
      orgName: "Northfield University",
      availableRuleCategories: NORTHFIELD_CATEGORIES,
      documentTitles: [],
    });
    expect(p.usage().calls).toBe(1);
    expect(p.usage().inputTokens).toBe(0);
  });
});

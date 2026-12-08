/**
 * THE ASK PIPELINE, end to end.
 *
 * These are the behavioural guarantees the product makes: it decomposes, it
 * decides deterministically, it combines, it refuses to invent, and it cites.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ask } from "@/lib/pipeline/ask";
import { recentQuestions, usageSummary } from "@/lib/db/repositories";
import { isAppError } from "@/lib/util/errors";
import { config } from "@/lib/config";
import { isBoolean, isChoice, isClassification, isScore } from "@/lib/decisions/types";
import type { OrganizationRow } from "@/lib/db/types";
import { createTestOrg, resetDatabase, seedSampleOrg, teardown } from "./helpers";

let northfield: OrganizationRow;
let harborline: OrganizationRow;

beforeAll(async () => {
  resetDatabase();
  northfield = await seedSampleOrg("northfield");
  harborline = await seedSampleOrg("harborline");
}, 120_000);

afterAll(() => teardown());

describe("input validation", () => {
  it("rejects an empty question", async () => {
    const error = await ask(northfield, "   ", { skipLogging: true }).then(
      () => null,
      (e) => e,
    );
    expect(isAppError(error)).toBe(true);
    expect((error as { code: string }).code).toBe("EMPTY_QUESTION");
  });

  it("rejects an over-long question", async () => {
    const error = await ask(northfield, "a".repeat(config.limits.maxQuestionChars + 1), {
      skipLogging: true,
    }).then(
      () => null,
      (e) => e,
    );
    expect((error as { code: string }).code).toBe("QUESTION_TOO_LONG");
  });
});

describe("an organization with no knowledge base", () => {
  it("says so rather than inventing an answer", async () => {
    const empty = await createTestOrg("Blank Org", `blank-${Date.now()}@example.com`);
    const result = await ask(empty, "What is your refund policy?", { skipLogging: true });

    expect(result.outcome).toBe("no_knowledge");
    expect(result.references).toHaveLength(0);
    expect(result.confidence).toBe(0);
    expect(result.answer).toMatch(/not uploaded any documents/i);
  });
});

describe("decomposition and parallel decisions", () => {
  it("extracts the facts stated in the question", async () => {
    const result = await ask(
      northfield,
      "I am a second-year student with a 3.8 GPA and I already have a sports scholarship. Am I eligible for the merit scholarship?",
      { skipLogging: true },
    );

    const facts = new Map(result.trace.understanding.facts.map((f) => [f.key, f.value]));
    expect(facts.get("gpa")).toBe(3.8);
    expect(facts.get("year_of_study")).toBe(2);
    expect(facts.get("has_sports_scholarship")).toBe(true);
  }, 30_000);

  it("runs several kinds of decision model for one question", async () => {
    const result = await ask(
      northfield,
      "I am a second-year student with a 3.8 GPA and I already have a sports scholarship. Am I eligible for the merit scholarship?",
      { skipLogging: true },
    );

    const kinds = new Set(result.trace.decisions.map((d) => d.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
    expect(result.trace.decisions.some(isClassification)).toBe(true);
    expect(result.trace.decisions.some(isBoolean)).toBe(true);
    expect(result.trace.decisions.some(isChoice)).toBe(true);
    expect(result.trace.decisions.some(isScore)).toBe(true);
  }, 30_000);

  it("every decision is attributed to a named model and is fast", async () => {
    const result = await ask(northfield, "Am I eligible for the merit scholarship with a 3.9 GPA?", {
      skipLogging: true,
    });

    for (const decision of result.trace.decisions) {
      expect(decision.model).toMatch(/-model\//);
      // Deterministic models: no network, so milliseconds at worst.
      expect(decision.elapsedMs).toBeLessThan(100);
    }
  }, 30_000);

  it("records a stage trace that names which engine ran each step", async () => {
    const result = await ask(northfield, "When do scholarship applications close?", {
      skipLogging: true,
    });

    const stages = result.trace.stages.map((s) => s.stage);
    expect(stages).toContain("tenant_context");
    expect(stages).toContain("understanding");
    expect(stages).toContain("retrieval");
    expect(stages).toContain("system1_decisions");
    expect(stages).toContain("combination");
    expect(stages).toContain("grounding_gate");
    expect(stages).toContain("answer_generation");

    const engines = new Set(result.trace.stages.map((s) => s.engine));
    expect(engines.has("llm")).toBe(true);
    expect(engines.has("system1")).toBe(true);
    expect(engines.has("application")).toBe(true);
    expect(engines.has("retrieval")).toBe(true);
  }, 30_000);
});

describe("multi-condition eligibility", () => {
  it("fails on the mutually exclusive award and names that as the reason", async () => {
    const result = await ask(
      northfield,
      "I am a second-year student with a 3.8 GPA and I already have a sports scholarship. Am I eligible for the merit scholarship?",
      { skipLogging: true },
    );

    expect(result.trace.combined.verdict).toBe("not_met");
    expect(result.trace.combined.blockers.join(" ")).toMatch(/sports scholarship/i);
    // The GPA and year conditions did pass, and that is reported.
    expect(result.trace.combined.met.join(" ")).toMatch(/3\.5|second year/i);
  }, 30_000);

  it("passes when every supplied condition is satisfied", async () => {
    const result = await ask(
      northfield,
      "I am in my third year, full-time, with a 3.6 GPA, 60 credits completed, no sports scholarship and a clean disciplinary record. Do I qualify for the merit scholarship?",
      { skipLogging: true },
    );

    expect(result.trace.combined.verdict).toBe("met");
    expect(result.trace.combined.blockers).toHaveLength(0);
  }, 30_000);

  it("fails first-year applicants despite a high GPA", async () => {
    const result = await ask(
      northfield,
      "I'm a first-year student with a 3.9 GPA. Can I get the merit scholarship?",
      { skipLogging: true },
    );

    expect(result.trace.combined.verdict).toBe("not_met");
    expect(result.trace.combined.blockers.join(" ")).toMatch(/second year/i);
  }, 30_000);

  it("is indeterminate — not negative — when no facts are supplied", async () => {
    const result = await ask(northfield, "Am I eligible for the merit scholarship?", {
      skipLogging: true,
    });

    expect(result.trace.combined.verdict).toBe("indeterminate");
    expect(result.trace.combined.missingFacts.length).toBeGreaterThan(0);
    // It still answers, with the criteria, rather than escalating to a human.
    expect(result.outcome).toBe("answered");
  }, 30_000);

  it("separates two independent decisions with different outcomes", async () => {
    const result = await ask(
      harborline,
      "My order was $90, it arrived damaged 12 days ago, and I still have the original packaging. Can I return it and claim for the damage?",
      { skipLogging: true },
    );

    const booleans = result.trace.decisions.filter(isBoolean);
    expect(booleans.length).toBeGreaterThan(0);

    // The 30-day return window is met; the 7-day visible-damage window is not.
    expect(result.trace.combined.met.join(" ")).toMatch(/30 days|original packaging/i);
    expect(result.trace.combined.blockers.join(" ")).toMatch(/7 calendar days/i);
  }, 30_000);
});

describe("groundedness", () => {
  it("declines a plausible question with no supporting document", async () => {
    const result = await ask(northfield, "What is the campus parking permit fee for staff vehicles?", {
      skipLogging: true,
    });

    expect(result.outcome).toBe("no_knowledge");
    expect(result.references).toHaveLength(0);
    expect(result.confidence).toBe(0);
  }, 30_000);

  it("declines general world knowledge", async () => {
    const result = await ask(northfield, "Who won the football match last night?", {
      skipLogging: true,
    });
    expect(result.outcome).toBe("no_knowledge");
  }, 30_000);

  it("answers an in-domain question and cites document and page", async () => {
    const result = await ask(harborline, "How do I raise a damage claim for a shipment?", {
      skipLogging: true,
    });

    expect(result.outcome).toBe("answered");
    expect(result.references.length).toBeGreaterThan(0);

    for (const reference of result.references) {
      expect(reference.filename).toMatch(/\.pdf$/);
      expect(reference.page).toMatch(/^Pages? \d+/);
      expect(reference.snippet.length).toBeGreaterThan(0);
    }
  }, 30_000);

  it("reports the gate decision in the trace", async () => {
    const declined = await ask(northfield, "Who won the football match last night?", {
      skipLogging: true,
    });
    const gate = declined.trace.stages.find((s) => s.stage === "grounding_gate");
    expect(gate?.detail).toMatch(/below the grounding threshold|outside the scope/i);
  }, 30_000);
});

describe("usage logging", () => {
  it("records one row per question, scoped to the organization", async () => {
    resetDatabase();
    const org = await seedSampleOrg("harborline");

    await ask(org, "What is your free shipping threshold?");
    await ask(org, "What is Harborline's employee pension contribution rate?");

    const summary = usageSummary(org.id);
    expect(summary.total).toBe(2);
    expect(summary.answered).toBe(1);
    expect(summary.noKnowledge).toBe(1);

    const recent = recentQuestions(org.id);
    expect(recent).toHaveLength(2);
    expect(recent[0]!.latency_ms).toBeGreaterThanOrEqual(0);
    expect(() => JSON.parse(recent[0]!.trace)).not.toThrow();
  }, 120_000);
});

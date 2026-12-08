import { z } from "zod";

/**
 * Typed contracts for the two LLM touchpoints in the pipeline.
 *
 * The LLM is used for exactly two things:
 *   1. UNDERSTANDING  — read a natural-language question, classify it, extract
 *                       the facts it asserts, and decompose it into structured
 *                       decision tasks + retrieval queries.
 *   2. GENERATION     — turn already-computed decision outcomes and retrieved
 *                       evidence into natural-language prose.
 *
 * It never decides anything. Every value that feeds a decision is either
 * extracted from the user's words (step 1) or computed by a System 1 model.
 */

// -----------------------------------------------------------------------------
// Question understanding / decomposition
// -----------------------------------------------------------------------------

export const QuestionTypeSchema = z.enum([
  "direct_information", // "What is the application deadline?"
  "policy",             // "What is the refund policy?"
  "procedural",         // "How do I appeal a decision?"
  "eligibility",        // "Am I eligible for X given Y and Z?"
  "comparison",         // "What's the difference between A and B?"
  "out_of_scope",       // not answerable from an internal knowledge base
]);
export type QuestionType = z.infer<typeof QuestionTypeSchema>;

/** A fact the visitor asserted about themselves or their situation. */
export const ExtractedFactSchema = z.object({
  /** snake_case key, e.g. "gpa", "year_of_study", "has_sports_scholarship". */
  key: z.string().min(1).max(64),
  value: z.union([z.string(), z.number(), z.boolean()]),
  /** The span of the question this came from, for the audit trail. */
  evidence: z.string().max(240).default(""),
});
export type ExtractedFact = z.infer<typeof ExtractedFactSchema>;

/**
 * One structured decision the application should make. The LLM proposes *what*
 * to decide; a System 1 model decides it.
 */
export const DecisionTaskSchema = z.object({
  id: z.string().min(1).max(48),
  type: z.enum(["boolean", "choice", "score", "classification"]),
  /** Human-readable statement of the sub-question. */
  question: z.string().min(1).max(300),
  /** For boolean tasks: the rule category to evaluate against. */
  ruleCategory: z.string().max(64).default(""),
  /** For choice tasks: the candidate options to pick between. */
  options: z.array(z.string().max(120)).max(12).default([]),
  /** Retrieval query that best surfaces evidence for this sub-question. */
  retrievalQuery: z.string().max(240).default(""),
});
export type DecisionTask = z.infer<typeof DecisionTaskSchema>;

export const UnderstandingSchema = z.object({
  questionType: QuestionTypeSchema,
  /** One-line restatement of what the visitor is actually asking. */
  intent: z.string().max(300).default(""),
  /** Topic/category keywords, used by the Choice model and for retrieval. */
  topics: z.array(z.string().max(60)).max(8).default([]),
  facts: z.array(ExtractedFactSchema).max(16).default([]),
  decisionTasks: z.array(DecisionTaskSchema).max(8).default([]),
  /** Paraphrases / keyword queries for multi-query retrieval. */
  retrievalQueries: z.array(z.string().max(240)).max(6).default([]),
  /** True when answering requires facts the visitor has not supplied. */
  needsMoreInfo: z.boolean().default(false),
  missingInfo: z.array(z.string().max(160)).max(6).default([]),
});
export type Understanding = z.infer<typeof UnderstandingSchema>;

// -----------------------------------------------------------------------------
// Answer generation
// -----------------------------------------------------------------------------

export const GeneratedAnswerSchema = z.object({
  answer: z.string().min(1),
  /** Indices into the evidence array that the answer actually relies on. */
  citedEvidence: z.array(z.number().int().nonnegative()).max(12).default([]),
  /** Set when the model judges the evidence insufficient. */
  insufficientEvidence: z.boolean().default(false),
  followUp: z.string().max(300).default(""),
});
export type GeneratedAnswer = z.infer<typeof GeneratedAnswerSchema>;

// -----------------------------------------------------------------------------
// Rule extraction (ingest-time, offline)
// -----------------------------------------------------------------------------

export const RuleConditionSchema = z.object({
  fact: z.string().min(1).max(64),
  op: z.enum(["eq", "neq", "gte", "gt", "lte", "lt", "in", "not_in", "is_true", "is_false", "between"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]).optional(),
  /** Human-readable description shown in the decision trace. */
  label: z.string().max(200).default(""),
});

export const ExtractedRuleSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.string().min(1).max(64),
  decisionType: z.enum(["boolean", "score", "choice"]),
  combinator: z.enum(["all", "any", "atLeast"]).default("all"),
  threshold: z.number().int().nonnegative().optional(),
  conditions: z.array(RuleConditionSchema).min(1).max(10),
  sourcePage: z.number().int().positive().nullable().default(null),
  sourceQuote: z.string().max(400).default(""),
  weight: z.number().min(0).max(10).default(1),
});
export type ExtractedRule = z.infer<typeof ExtractedRuleSchema>;

export const RuleExtractionSchema = z.object({
  rules: z.array(ExtractedRuleSchema).max(40).default([]),
});

// -----------------------------------------------------------------------------
// Provider interface
// -----------------------------------------------------------------------------

export interface LlmUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmProvider {
  readonly name: string;
  /** True when this provider is a real model rather than the offline fallback. */
  readonly isLive: boolean;

  understand(input: {
    question: string;
    orgName: string;
    availableRuleCategories: string[];
    documentTitles: string[];
    history?: Array<{ role: "visitor" | "assistant"; content: string }>;
  }): Promise<Understanding>;

  generateAnswer(input: {
    question: string;
    orgName: string;
    understanding: Understanding;
    evidence: Array<{ index: number; source: string; page: string; heading: string; text: string }>;
    decisionSummary: string;
    outcome: "answered" | "no_knowledge" | "needs_human";
  }): Promise<GeneratedAnswer>;

  extractRules(input: {
    orgName: string;
    filename: string;
    passages: Array<{ page: number; heading: string; text: string }>;
  }): Promise<ExtractedRule[]>;

  usage(): LlmUsage;
}

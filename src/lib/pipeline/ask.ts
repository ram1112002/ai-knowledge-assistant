/**
 * ============================================================================
 * THE ASK PIPELINE
 * ============================================================================
 *
 * Visitor question
 *   -> [1] tenant resolution            (application logic, server-side)
 *   -> [2] understanding / decomposition (LLM — language only)
 *   -> [3] hybrid retrieval, multi-query (application logic + retrieval models)
 *   -> [4] System 1 decisions, PARALLEL  (deterministic models — no LLM)
 *   -> [5] combination                   (application logic)
 *   -> [6] grounding gate                (application logic)
 *   -> [7] answer generation             (LLM — language only)
 *   -> answer + references + trace
 *
 * The separation is the point. The LLM reads language at [2] and writes
 * language at [7]. Everything in between — what to decide, what the decisions
 * are, how they combine, and whether the result is grounded enough to say out
 * loud — is deterministic code that can be unit-tested and replayed.
 *
 * Step [4] runs every independent decision concurrently: the decomposition
 * step is instructed to emit independent tasks precisely so this is safe.
 */
import { config } from "@/lib/config";
import {
  listDocuments,
  listRules,
  logQuestion,
} from "@/lib/db/repositories";
import type { DecisionRuleRow, OrganizationRow } from "@/lib/db/types";
import { getFallbackLlm, getLlm } from "@/lib/llm";
import type { DecisionTask, LlmProvider, Understanding } from "@/lib/llm/types";
import { retrieve, type RetrievedChunk } from "@/lib/retrieval/retriever";
import { runBooleanDecision } from "@/lib/decisions/boolean-model";
import { runChoiceDecision, type ChoiceOption } from "@/lib/decisions/choice-model";
import { runClassificationDecision } from "@/lib/decisions/classification-model";
import { runScoreDecision } from "@/lib/decisions/score-model";
import { combineDecisions, type CombinedResult } from "@/lib/decisions/combiner";
import {
  isBoolean,
  type Decision,
  type FactBag,
  type FailedDecision,
} from "@/lib/decisions/types";
import { AppError } from "@/lib/util/errors";

// -----------------------------------------------------------------------------
// Public shapes
// -----------------------------------------------------------------------------

export interface SourceReference {
  /** Index used by the generator's citedEvidence array. */
  index: number;
  documentId: string;
  filename: string;
  page: string;
  heading: string;
  snippet: string;
  score: number;
  /** True when the answer generator explicitly cited this passage. */
  cited: boolean;
}

export interface AskTraceStage {
  stage: string;
  detail: string;
  elapsedMs: number;
  engine: "llm" | "system1" | "application" | "retrieval";
}

export interface AskResult {
  answer: string;
  outcome: "answered" | "no_knowledge" | "needs_human";
  confidence: number;
  references: SourceReference[];
  followUp: string;
  /** Everything the dashboard/demo needs to show how the answer was produced. */
  trace: {
    organization: { id: string; name: string };
    understanding: {
      questionType: string;
      intent: string;
      topics: string[];
      facts: Array<{ key: string; value: unknown; evidence: string }>;
      decisionTasks: Array<{ id: string; type: string; question: string }>;
      retrievalQueries: string[];
      missingInfo: string[];
      engine: string;
      live: boolean;
    };
    retrieval: {
      chunksConsidered: number;
      chunksUsed: number;
      coverage: number;
      queriesRun: number;
      denseChannelAvailable: boolean;
    };
    decisions: Decision[];
    combined: CombinedResult;
    stages: AskTraceStage[];
    totalMs: number;
    llmCalls: number;
    degraded: boolean;
    degradedReason: string;
  };
}

export interface AskOptions {
  history?: Array<{ role: "visitor" | "assistant"; content: string }>;
  /** Skip usage logging (used by the evaluation script). */
  skipLogging?: boolean;
}

// -----------------------------------------------------------------------------
// Pipeline
// -----------------------------------------------------------------------------

export async function ask(
  org: OrganizationRow,
  rawQuestion: string,
  options: AskOptions = {},
): Promise<AskResult> {
  const pipelineStart = performance.now();
  const stages: AskTraceStage[] = [];

  const mark = (
    stage: string,
    engine: AskTraceStage["engine"],
    startedAt: number,
    detail: string,
  ) => {
    stages.push({
      stage,
      engine,
      detail,
      elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
    });
  };

  // ---- [0] input validation ------------------------------------------------
  const question = rawQuestion.trim();
  if (!question) {
    throw new AppError("EMPTY_QUESTION", "Please type a question first.", 400);
  }
  if (question.length > config.limits.maxQuestionChars) {
    throw new AppError(
      "QUESTION_TOO_LONG",
      `Questions are limited to ${config.limits.maxQuestionChars} characters.`,
      400,
    );
  }

  // ---- [1] tenant context (strictly org-scoped reads) ----------------------
  const contextStart = performance.now();
  const documents = listDocuments(org.id).filter((d) => d.status === "ready");
  const rules = listRules(org.id, { enabledOnly: true });
  const documentNames = new Map(documents.map((d) => [d.id, d.filename]));
  const ruleCategories = [...new Set(rules.map((r) => r.category))].sort();
  mark(
    "tenant_context",
    "application",
    contextStart,
    `${documents.length} document(s), ${rules.length} rule(s), ${ruleCategories.length} rule categor(ies)`,
  );

  if (documents.length === 0) {
    const result = emptyKnowledgeBaseResult(org, question, stages, pipelineStart);
    if (!options.skipLogging) logResult(org.id, question, result);
    return result;
  }

  // ---- [2] understanding / decomposition (LLM) -----------------------------
  let llm: LlmProvider = getLlm();
  let degraded = false;
  let degradedReason = "";

  const understandStart = performance.now();
  let understanding: Understanding;
  try {
    understanding = await llm.understand({
      question,
      orgName: org.name,
      availableRuleCategories: ruleCategories,
      documentTitles: documents.map((d) => d.filename),
      history: options.history,
    });
  } catch (e) {
    // Provider failure must degrade, not 500. Swap in the deterministic
    // provider for the rest of the request and record why.
    degraded = true;
    degradedReason =
      e instanceof AppError ? e.message : "The language model was unavailable.";
    llm = getFallbackLlm();
    understanding = await llm.understand({
      question,
      orgName: org.name,
      availableRuleCategories: ruleCategories,
      documentTitles: documents.map((d) => d.filename),
      history: options.history,
    });
  }
  mark(
    "understanding",
    "llm",
    understandStart,
    `type=${understanding.questionType}, ${understanding.facts.length} fact(s), ` +
      `${understanding.decisionTasks.length} decision task(s), ${understanding.retrievalQueries.length} extra quer(ies)` +
      (degraded ? " [degraded to offline provider]" : ""),
  );

  // ---- [3] hybrid retrieval (multi-query) ----------------------------------
  const retrievalStart = performance.now();
  const taskQueries = understanding.decisionTasks
    .map((t) => t.retrievalQuery)
    .filter((q): q is string => Boolean(q && q.trim()));

  const retrieval = await retrieve(org.id, question, {
    extraQueries: [
      ...understanding.retrievalQueries,
      ...taskQueries,
      ...(understanding.topics.length > 0 ? [understanding.topics.join(" ")] : []),
    ],
  });
  mark(
    "retrieval",
    "retrieval",
    retrievalStart,
    `${retrieval.chunks.length} chunk(s) from ${retrieval.stats.orgChunkCount} in tenant index; ` +
      `coverage=${retrieval.coverage}; channels=${retrieval.stats.denseChannelAvailable ? "lexical+dense" : "lexical"}`,
  );

  // ---- [4] System 1 decisions, in parallel ---------------------------------
  const decisionsStart = performance.now();
  const facts = toFactBag(understanding);

  const decisions = await runDecisionsInParallel({
    tasks: understanding.decisionTasks,
    question,
    understanding,
    rules,
    facts,
    documentNames,
    chunks: retrieval.chunks,
    retrievalCoverage: retrieval.coverage,
  });
  mark(
    "system1_decisions",
    "system1",
    decisionsStart,
    `${decisions.length} decision(s) evaluated concurrently: ` +
      decisions.map((d) => `${d.taskId}(${d.kind})`).join(", "),
  );

  // ---- [5] combination (application logic) ---------------------------------
  const combineStart = performance.now();
  const combined = combineDecisions(decisions);
  mark(
    "combination",
    "application",
    combineStart,
    `verdict=${combined.verdict}, confidence=${combined.confidence}, ` +
      `${combined.blockers.length} blocker(s), ${combined.missingFacts.length} missing fact(s)`,
  );

  // ---- [6] grounding gate (application logic) ------------------------------
  const gateStart = performance.now();
  const gate = evaluateGroundingGate({
    retrievalCoverage: retrieval.coverage,
    topRawScore: retrieval.topRawScore,
    chunkCount: retrieval.chunks.length,
    questionType: understanding.questionType,
    combined,
    factsSupplied: Object.keys(facts).length,
  });
  mark("grounding_gate", "application", gateStart, gate.reason);

  // ---- [7] answer generation (LLM) -----------------------------------------
  const evidence = retrieval.chunks.slice(0, config.retrieval.topK).map((chunk, index) => ({
    index,
    source: chunk.filename,
    page: pageLabel(chunk),
    heading: chunk.heading,
    text: chunk.text,
  }));

  const generationStart = performance.now();
  let generated;
  try {
    generated = await llm.generateAnswer({
      question,
      orgName: org.name,
      understanding,
      evidence: gate.outcome === "no_knowledge" ? [] : evidence,
      decisionSummary: combined.summary,
      outcome: gate.outcome,
    });
  } catch (e) {
    degraded = true;
    degradedReason =
      degradedReason ||
      (e instanceof AppError ? e.message : "The language model was unavailable.");
    generated = await getFallbackLlm().generateAnswer({
      question,
      orgName: org.name,
      understanding,
      evidence: gate.outcome === "no_knowledge" ? [] : evidence,
      decisionSummary: combined.summary,
      outcome: gate.outcome,
    });
  }
  mark(
    "answer_generation",
    "llm",
    generationStart,
    `${generated.answer.length} chars, ${generated.citedEvidence.length} citation(s)` +
      (generated.insufficientEvidence ? ", flagged insufficient evidence" : ""),
  );

  // The generator gets the final say on whether the evidence held up: if it
  // says it did not, we honour that rather than presenting a hedged answer as
  // a real one.
  let outcome = gate.outcome;
  if (generated.insufficientEvidence && outcome === "answered") outcome = "no_knowledge";

  const citedSet = new Set(generated.citedEvidence);
  const references: SourceReference[] =
    outcome === "no_knowledge"
      ? []
      : retrieval.chunks.slice(0, config.retrieval.topK).map((chunk, index) => ({
          index,
          documentId: chunk.documentId,
          filename: chunk.filename,
          page: pageLabel(chunk),
          heading: chunk.heading,
          snippet: snippet(chunk.text),
          score: chunk.score,
          cited: citedSet.has(index),
        }));

  // Prefer showing only what the answer actually leaned on; fall back to the
  // top passages when the generator cited nothing.
  const citedReferences = references.filter((r) => r.cited);
  const finalReferences = citedReferences.length > 0 ? citedReferences : references.slice(0, 3);

  const confidence = finalConfidence({
    gateConfidence: gate.confidence,
    combinedConfidence: combined.confidence,
    hasDecisions: combined.decisionCount > 0,
    outcome,
  });

  const result: AskResult = {
    answer: generated.answer.trim(),
    outcome,
    confidence,
    references: finalReferences,
    followUp: generated.followUp?.trim() ?? "",
    trace: {
      organization: { id: org.id, name: org.name },
      understanding: {
        questionType: understanding.questionType,
        intent: understanding.intent,
        topics: understanding.topics,
        facts: understanding.facts.map((f) => ({
          key: f.key,
          value: f.value,
          evidence: f.evidence,
        })),
        decisionTasks: understanding.decisionTasks.map((t) => ({
          id: t.id,
          type: t.type,
          question: t.question,
        })),
        retrievalQueries: understanding.retrievalQueries,
        missingInfo: understanding.missingInfo,
        engine: llm.name,
        live: llm.isLive,
      },
      retrieval: {
        chunksConsidered: retrieval.stats.orgChunkCount,
        chunksUsed: retrieval.chunks.length,
        coverage: retrieval.coverage,
        queriesRun: retrieval.stats.queriesRun,
        denseChannelAvailable: retrieval.stats.denseChannelAvailable,
      },
      decisions,
      combined,
      stages,
      totalMs: Number((performance.now() - pipelineStart).toFixed(2)),
      llmCalls: llm.usage().calls,
      degraded,
      degradedReason,
    },
  };

  if (!options.skipLogging) logResult(org.id, question, result);
  return result;
}

// -----------------------------------------------------------------------------
// Step 4 — parallel System 1 execution
// -----------------------------------------------------------------------------

interface DecisionRunInput {
  tasks: DecisionTask[];
  question: string;
  understanding: Understanding;
  rules: DecisionRuleRow[];
  facts: FactBag;
  documentNames: Map<string, string>;
  chunks: RetrievedChunk[];
  retrievalCoverage: number;
}

/**
 * Executes every decision task concurrently.
 *
 * Each model is wrapped so that one failing model degrades to a FailedDecision
 * rather than rejecting the whole request — the combiner then excludes it and
 * reports the degradation. This is the "decision-model failure" error path the
 * brief asks for.
 */
async function runDecisionsInParallel(input: DecisionRunInput): Promise<Decision[]> {
  const tasks = input.tasks.length > 0 ? input.tasks : defaultTasks(input);

  const settled = await Promise.all(
    tasks.map(async (task): Promise<Decision> => {
      try {
        // Yield to the event loop so the models genuinely interleave rather
        // than running as one synchronous block.
        await Promise.resolve();
        return runSingleDecision(task, input);
      } catch (e) {
        const failed: FailedDecision = {
          kind: task.type,
          taskId: task.id,
          question: task.question,
          value: null,
          failedWith: e instanceof Error ? e.message : String(e),
          confidence: 0,
          explanation: "This decision model failed and was excluded from the result.",
          model: `${task.type}-model`,
          elapsedMs: 0,
          provenance: [],
        };
        return failed;
      }
    }),
  );

  return settled;
}

function runSingleDecision(task: DecisionTask, input: DecisionRunInput): Decision {
  switch (task.type) {
    case "classification":
      return runClassificationDecision(task.id, task.question, input.question);

    case "boolean": {
      const relevant = selectRules(input.rules, task.ruleCategory);
      return runBooleanDecision({
        taskId: task.id,
        question: task.question,
        rules: relevant,
        facts: input.facts,
        documentNames: input.documentNames,
      });
    }

    case "choice": {
      const options = buildChoiceOptions(task, input);
      return runChoiceDecision({
        taskId: task.id,
        question: task.question,
        queryText: [input.question, ...input.understanding.topics].join(" "),
        options,
      });
    }

    case "score": {
      const relevant = selectRules(input.rules, task.ruleCategory);
      const booleanProbe = runBooleanDecision({
        taskId: `${task.id}__probe`,
        question: task.question,
        rules: relevant,
        facts: input.facts,
        documentNames: input.documentNames,
      });

      const requiredFacts = new Set<string>();
      for (const rule of relevant) {
        try {
          const parsed = JSON.parse(rule.definition) as { conditions?: Array<{ fact: string }> };
          for (const c of parsed.conditions ?? []) requiredFacts.add(c.fact);
        } catch {
          // Malformed definitions are already reported by the boolean model.
        }
      }
      const suppliedRequired = [...requiredFacts].filter((f) => Object.hasOwn(input.facts, f));

      const decided = booleanProbe.satisfied.length + booleanProbe.failed.length;

      return runScoreDecision({
        taskId: task.id,
        question: task.question,
        components: {
          retrievalStrength: input.retrievalCoverage,
          ruleSatisfaction: decided === 0 ? 0 : booleanProbe.satisfied.length / decided,
          supportingSources: new Set([
            ...input.chunks.slice(0, 5).map((c) => `${c.documentId}:${c.pageStart}`),
            ...relevant.map((r) => `rule:${r.id}`),
          ]).size,
          factCompleteness:
            requiredFacts.size === 0 ? 0 : suppliedRequired.length / requiredFacts.size,
          hasBlockingFailure: booleanProbe.value === "false",
        },
        provenance: booleanProbe.provenance,
      });
    }

    default:
      throw new Error(`unsupported decision type: ${String(task.type)}`);
  }
}

/** Rules for a category, falling back to all rules when the category is unknown. */
function selectRules(rules: DecisionRuleRow[], category: string): DecisionRuleRow[] {
  if (!category) return [];
  const exact = rules.filter((r) => r.category === category);
  if (exact.length > 0) return exact;

  // Tolerate near-miss category names from the LLM (singular/plural, spacing).
  const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const target = normalise(category);
  const fuzzy = rules.filter((r) => {
    const n = normalise(r.category);
    return n === target || n.includes(target) || target.includes(n);
  });
  return fuzzy;
}

function buildChoiceOptions(task: DecisionTask, input: DecisionRunInput): ChoiceOption[] {
  // Prefer the LLM's proposed options; otherwise choose between the tenant's
  // own rule categories, which is the decision that actually matters.
  const ids =
    task.options.length > 0
      ? task.options
      : [...new Set(input.rules.map((r) => r.category))];

  return ids.map((id) => {
    const normalised = id.trim();
    const matching = input.rules.filter(
      (r) => r.category.toLowerCase() === normalised.toLowerCase(),
    );

    const corpus: string[] = [
      ...matching.map((r) => r.name),
      ...matching.map((r) => r.source_quote).filter(Boolean),
    ];

    // Add retrieved passages whose document supplied rules in this category,
    // so the profile reflects the real language of that policy area.
    const docIds = new Set(matching.map((r) => r.document_id).filter(Boolean));
    for (const chunk of input.chunks) {
      if (docIds.has(chunk.documentId)) corpus.push(chunk.heading, chunk.text.slice(0, 600));
    }

    return {
      id: normalised,
      label: normalised.replace(/_/g, " "),
      corpus: corpus.filter(Boolean),
      provenance: matching.slice(0, 3).map((r) => ({
        ruleId: r.id,
        ruleName: r.name,
        documentId: r.document_id,
        filename: r.document_id ? input.documentNames.get(r.document_id) : undefined,
        page: r.source_page,
        quote: r.source_quote || undefined,
      })),
    };
  });
}

/**
 * When the understanding step proposes no decisions (a plain lookup question),
 * we still run the classification model. It is nearly free and it is what the
 * grounding gate uses to calibrate strictness.
 */
function defaultTasks(input: DecisionRunInput): DecisionTask[] {
  const tasks: DecisionTask[] = [
    {
      id: "route",
      type: "classification",
      question: "What kind of question is this?",
      ruleCategory: "",
      options: [],
      retrievalQuery: "",
    },
  ];

  const categories = [...new Set(input.rules.map((r) => r.category))];
  if (categories.length > 1) {
    tasks.push({
      id: "which_policy",
      type: "choice",
      question: "Which policy category governs this question?",
      ruleCategory: "",
      options: categories,
      retrievalQuery: "",
    });
  }

  return tasks;
}

// -----------------------------------------------------------------------------
// Step 6 — grounding gate
// -----------------------------------------------------------------------------

interface GateResult {
  outcome: "answered" | "no_knowledge" | "needs_human";
  confidence: number;
  reason: string;
}

/**
 * Decides whether we are entitled to answer at all.
 *
 * This is deliberately application logic rather than a model judgement: "do
 * not invent an answer" is a product guarantee, and it should not depend on an
 * LLM's willingness to admit ignorance.
 */
function evaluateGroundingGate(input: {
  retrievalCoverage: number;
  topRawScore: number;
  chunkCount: number;
  questionType: string;
  combined: CombinedResult;
  /** How many facts the visitor actually stated about their situation. */
  factsSupplied: number;
}): GateResult {
  if (input.chunkCount === 0 || input.topRawScore <= 0) {
    return {
      outcome: "no_knowledge",
      confidence: 0,
      reason: "No passage in this organization's knowledge base matched the question.",
    };
  }

  if (input.questionType === "out_of_scope") {
    return {
      outcome: "no_knowledge",
      confidence: 0.2,
      reason: "Classified as outside the scope of an internal knowledge base.",
    };
  }

  if (input.retrievalCoverage < config.retrieval.minEvidenceScore) {
    return {
      outcome: "no_knowledge",
      confidence: Number(input.retrievalCoverage.toFixed(3)),
      reason:
        `Retrieval coverage ${input.retrievalCoverage} is below the grounding threshold ` +
        `${config.retrieval.minEvidenceScore}; declining to answer rather than guess.`,
    };
  }

  // Human review is for the case where the visitor genuinely asked for a
  // personal determination — they told us something about their situation —
  // but too much is still unknown to decide responsibly.
  //
  // It is explicitly NOT for a question asked in the abstract ("can I hold two
  // scholarships?", "am I eligible for the merit award?" with no details). The
  // right answer there is to state the criteria and ask for the specifics, not
  // to escalate to a person. That is why factsSupplied gates this branch.
  if (
    input.combined.verdict === "indeterminate" &&
    input.factsSupplied > 0 &&
    input.combined.missingFacts.length > 3 &&
    input.combined.met.length === 0
  ) {
    return {
      outcome: "needs_human",
      confidence: 0.3,
      reason:
        `The visitor asked for a personal determination but ${input.combined.missingFacts.length} ` +
        "required facts are unknown and none are satisfied; flagged for human review.",
    };
  }

  return {
    outcome: "answered",
    confidence: Number(Math.min(0.98, 0.4 + 0.6 * input.retrievalCoverage).toFixed(3)),
    reason: `Coverage ${input.retrievalCoverage} clears the grounding threshold; answering.`,
  };
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function toFactBag(understanding: Understanding): FactBag {
  const bag: FactBag = {};
  for (const fact of understanding.facts) {
    // Later mentions win: a visitor correcting themselves mid-question should
    // not be overridden by their first statement.
    bag[fact.key] = fact.value;
  }
  return bag;
}

function finalConfidence(input: {
  gateConfidence: number;
  combinedConfidence: number;
  hasDecisions: boolean;
  outcome: string;
}): number {
  if (input.outcome === "no_knowledge") return 0;
  if (!input.hasDecisions) return Number(input.gateConfidence.toFixed(3));
  // Retrieval grounding and decision certainty both have to hold up.
  const blended = 0.45 * input.gateConfidence + 0.55 * input.combinedConfidence;
  return Number(Math.max(0, Math.min(1, blended)).toFixed(3));
}

export function pageLabel(chunk: { pageStart: number; pageEnd: number }): string {
  return chunk.pageStart === chunk.pageEnd
    ? `Page ${chunk.pageStart}`
    : `Pages ${chunk.pageStart}–${chunk.pageEnd}`;
}

function snippet(text: string, max = 320): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max).trimEnd()}…`;
}

function emptyKnowledgeBaseResult(
  org: OrganizationRow,
  question: string,
  stages: AskTraceStage[],
  pipelineStart: number,
): AskResult {
  const combined = combineDecisions([]);
  return {
    answer:
      `${org.name} has not uploaded any documents to this assistant's knowledge base yet, ` +
      "so there is nothing for me to answer from.",
    outcome: "no_knowledge",
    confidence: 0,
    references: [],
    followUp: "",
    trace: {
      organization: { id: org.id, name: org.name },
      understanding: {
        questionType: "unknown",
        intent: "",
        topics: [],
        facts: [],
        decisionTasks: [],
        retrievalQueries: [],
        missingInfo: [],
        engine: "none",
        live: false,
      },
      retrieval: {
        chunksConsidered: 0,
        chunksUsed: 0,
        coverage: 0,
        queriesRun: 0,
        denseChannelAvailable: false,
      },
      decisions: [],
      combined,
      stages,
      totalMs: Number((performance.now() - pipelineStart).toFixed(2)),
      llmCalls: 0,
      degraded: false,
      degradedReason: "",
    },
  };
}

function logResult(orgId: string, question: string, result: AskResult): void {
  try {
    logQuestion(orgId, {
      question,
      questionType: result.trace.understanding.questionType,
      outcome: result.outcome,
      confidence: result.confidence,
      decisionCount: result.trace.decisions.length,
      referenceCount: result.references.length,
      latencyMs: Math.round(result.trace.totalMs),
      llmCalls: result.trace.llmCalls,
      trace: {
        stages: result.trace.stages,
        verdict: result.trace.combined.verdict,
        decisions: result.trace.decisions.map((d) => ({
          taskId: d.taskId,
          kind: d.kind,
          value: isBoolean(d) ? d.value : (d as { value?: unknown }).value ?? null,
          model: d.model,
          elapsedMs: d.elapsedMs,
        })),
        degraded: result.trace.degraded,
      },
    });
  } catch {
    // Usage logging must never break an answer.
  }
}

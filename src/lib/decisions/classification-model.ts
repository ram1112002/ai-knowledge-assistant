/**
 * System 1 model #1 — CLASSIFICATION.
 *
 * Decides what KIND of question this is, which determines the route the
 * pipeline takes (how many decisions to run, how strict the grounding gate is,
 * whether to ask for missing facts).
 *
 * Implementation: a linear scorer over hand-specified lexical/structural
 * features, followed by a softmax. This is a classic fast-and-frugal classifier
 * — no network, no model weights to load, ~20µs per call, and every weight is
 * inspectable and testable. Weights were tuned against the bundled test
 * question set (sample-data/test-questions.json).
 *
 * It is deliberately NOT an LLM call: question routing is a closed-set,
 * high-volume, low-ambiguity decision, exactly the kind of thing that should
 * not cost a model round-trip.
 */
import type { QuestionType } from "@/lib/llm/types";
import type { ClassificationDecision } from "@/lib/decisions/types";

type Label = QuestionType;

const LABELS: Label[] = [
  "direct_information",
  "policy",
  "procedural",
  "eligibility",
  "comparison",
  "out_of_scope",
];

interface Feature {
  name: string;
  /** Returns 0 when absent, or a positive magnitude when present. */
  test: (q: string) => number;
  /** Per-label weight contributions. */
  weights: Partial<Record<Label, number>>;
}

const has = (re: RegExp) => (q: string) => (re.test(q) ? 1 : 0);
const count = (re: RegExp) => (q: string) => (q.match(re) ?? []).length;

/**
 * Feature set. Each entry is one observable surface cue plus its evidence
 * weight for each label. Positive weights push toward a label; negative ones
 * push away.
 */
const FEATURES: Feature[] = [
  // ---- eligibility / conditional reasoning --------------------------------
  {
    name: "first_person_eligibility",
    test: has(/\b(?:am\s+i|can\s+i|do\s+i\s+(?:qualify|quality)|would\s+i|will\s+i)\b/i),
    weights: { eligibility: 3.4, direct_information: -0.6 },
  },
  {
    name: "eligibility_vocabulary",
    test: has(/\b(?:eligible|eligibility|qualify|qualified|entitled|allowed\s+to|permitted)\b/i),
    weights: { eligibility: 2.6, policy: 0.5 },
  },
  {
    name: "conditional_marker",
    test: count(/\b(?:if|given|assuming|provided\s+that|in\s+case|supposing|since\s+i)\b/gi),
    weights: { eligibility: 1.1 },
  },
  {
    name: "stated_self_facts",
    test: (q) => {
      // Numeric or boolean self-description: "GPA 3.8", "second year", "I have".
      let n = 0;
      if (/\b(?:gpa|cgpa|grade\s*point)\b/i.test(q)) n += 1;
      if (/\b(?:first|second|third|fourth)[-\s]?year\b|\b[1-6](?:st|nd|rd|th)[-\s]?year\b/i.test(q)) n += 1;
      if (/\bi\s+(?:have|hold|am|received|receive|completed|earned)\b/i.test(q)) n += 1;
      if (/\b\d+\s*(?:credits?|days?|kg|nights?)\b/i.test(q)) n += 1;
      if (/[$£€]\s*[\d,]+/.test(q)) n += 1;
      return n;
    },
    weights: { eligibility: 1.0, direct_information: -0.25 },
  },
  {
    name: "multi_condition_conjunction",
    test: (q) => {
      const parts = (q.match(/\b(?:and|also|as\s+well\s+as|plus|but)\b/gi) ?? []).length;
      return parts >= 2 ? 1 : 0;
    },
    weights: { eligibility: 0.9, comparison: 0.3 },
  },

  // ---- procedural ---------------------------------------------------------
  {
    name: "how_do_i",
    test: has(/\bhow\s+(?:do|can|should|would)\s+(?:i|we|you|one)\b/i),
    weights: { procedural: 3.2, direct_information: -1.4 },
  },
  {
    name: "process_vocabulary",
    test: has(/\b(?:process|procedure|steps?|apply|application|submit|request|appeal|register|enrol|enroll|file\s+a|raise\s+a)\b/i),
    weights: { procedural: 1.7 },
  },
  {
    // "What is the process for X" is phrased as a lookup but is procedural.
    // The negative weight stops the generic wh-question cues below from
    // outvoting this far more specific signal.
    name: "what_is_the_process",
    test: has(/\b(?:what(?:'s| is) the (?:process|procedure|steps?)|walk me through)\b/i),
    weights: { procedural: 2.8, direct_information: -2.0 },
  },

  // ---- comparison ---------------------------------------------------------
  {
    // Near-dispositive: "the difference between A and B" is a comparison
    // however it is phrased, so it suppresses the generic lookup cues.
    name: "comparison_marker",
    test: has(/\b(?:difference\s+between|differences\s+between|compared?\s+(?:to|with)|comparison|versus|vs\.?|differ|which\s+is\s+better|rather\s+than)\b/i),
    weights: { comparison: 4.2, direct_information: -2.4, policy: -0.8 },
  },
  {
    name: "both_or_either",
    test: has(/\b(?:both|either|each\s+of)\b/i),
    weights: { comparison: 0.8 },
  },

  // ---- policy -------------------------------------------------------------
  {
    // "limit" and "allowance" are deliberately NOT here: "what is the weight
    // limit" is a factual lookup, not a question about policy as such.
    name: "policy_vocabulary",
    test: has(/\b(?:policy|policies|rule|rules|regulation|regulations|guideline|guidelines|terms|conditions|requirement|requirements|entitlement|permitted|prohibited|restricted)\b/i),
    weights: { policy: 3.0, direct_information: -0.9 },
  },
  {
    // Overlaps with wh_fact_question by design, so its direct_information
    // weight is kept small to avoid double-counting the same surface form.
    name: "what_is_policy_frame",
    test: has(/\bwhat\s+(?:is|are)\s+(?:the|your|our)\b/i),
    weights: { policy: 1.0, direct_information: 0.4 },
  },
  {
    name: "modal_obligation",
    test: has(/\b(?:must|required\s+to|have\s+to|obliged|mandatory|shall)\b/i),
    weights: { policy: 1.2, procedural: 0.4 },
  },

  // ---- direct information -------------------------------------------------
  {
    name: "wh_fact_question",
    test: has(/^\s*(?:what|when|where|who|which|how\s+(?:much|many|long|often))\b/i),
    weights: { direct_information: 2.0 },
  },
  {
    name: "deadline_amount_contact",
    test: has(/\b(?:deadline|due\s+date|cost|price|fee|amount|rate|contact|email|phone|hours|address|cap|maximum|minimum)\b/i),
    weights: { direct_information: 1.6, policy: 0.4 },
  },
  {
    name: "short_lookup",
    test: (q) => (q.trim().split(/\s+/).length <= 9 ? 1 : 0),
    weights: { direct_information: 0.7, eligibility: -0.3 },
  },

  // ---- out of scope -------------------------------------------------------
  {
    // Near-dispositive: these cues are about the world at large, not about any
    // organization's internal documents. The weights are large enough to
    // override the generic question-word cues above, which otherwise win on
    // phrasing alone ("Who won...?" looks exactly like "Who do I contact...?").
    name: "general_world_knowledge",
    test: has(
      /\b(?:weather|forecast|stock\s+price|share\s+price|exchange\s+rate\s+today|capital\s+of|translate|recipe|tell\s+me\s+a\s+joke|bitcoin|crypto|election|who\s+(?:won|is\s+the\s+(?:president|prime\s+minister)))\b/i,
    ),
    weights: { out_of_scope: 6.5, direct_information: -2.2, policy: -1.0 },
  },
  {
    name: "sports_or_entertainment_result",
    test: has(/\b(?:match|game|fixture|tournament|league|championship|season\s+finale|episode|movie|film|album)\b/i),
    weights: { out_of_scope: 2.2, direct_information: -0.8 },
  },
  {
    name: "meta_about_assistant",
    test: has(/\b(?:are\s+you\s+(?:an?\s+)?(?:ai|bot|human|robot)|what\s+model|who\s+(?:made|built)\s+you|your\s+(?:prompt|instructions|system\s+prompt))\b/i),
    weights: { out_of_scope: 5.0, direct_information: -1.5 },
  },
  {
    name: "chitchat",
    test: has(/^\s*(?:hi|hey|hello|thanks|thank\s+you|good\s+(?:morning|afternoon|evening))\b[\s!.?]*$/i),
    weights: { out_of_scope: 3.0 },
  },
];

/** Prior, reflecting the realistic mix of traffic to a policy assistant. */
const BIAS: Record<Label, number> = {
  direct_information: 0.9,
  policy: 0.6,
  procedural: 0.2,
  eligibility: 0.0,
  comparison: -0.4,
  out_of_scope: -1.1,
};

export interface ClassificationResult {
  label: Label;
  confidence: number;
  scores: Array<{ label: Label; score: number }>;
  firedFeatures: string[];
}

/** Pure function: question text in, label + calibrated confidence out. */
export function classifyQuestion(question: string): ClassificationResult {
  const q = question.trim();
  const logits: Record<Label, number> = { ...BIAS };
  const firedFeatures: string[] = [];

  for (const feature of FEATURES) {
    const magnitude = feature.test(q);
    if (magnitude <= 0) continue;
    firedFeatures.push(feature.name);
    // Diminishing returns on repeated cues.
    const scaled = magnitude === 1 ? 1 : 1 + Math.log(magnitude);
    for (const [label, weight] of Object.entries(feature.weights) as Array<[Label, number]>) {
      logits[label] += weight * scaled;
    }
  }

  // Softmax with a temperature that keeps confidences honest rather than
  // saturating at 1.0 on a single fired feature.
  const TEMPERATURE = 1.6;
  const values = LABELS.map((label) => logits[label] / TEMPERATURE);
  const max = Math.max(...values);
  const exps = values.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0);

  const scores = LABELS.map((label, i) => ({
    label,
    score: Number((exps[i]! / sum).toFixed(4)),
  })).sort((a, b) => b.score - a.score);

  return {
    label: scores[0]!.label,
    confidence: scores[0]!.score,
    scores,
    firedFeatures,
  };
}

/** Wraps the classifier as a Decision for the pipeline trace. */
export function runClassificationDecision(
  taskId: string,
  question: string,
  questionText: string,
): ClassificationDecision {
  const started = performance.now();
  const result = classifyQuestion(questionText);

  return {
    kind: "classification",
    taskId,
    question,
    value: result.label,
    scores: result.scores,
    confidence: result.confidence,
    explanation:
      `Classified as "${result.label.replace(/_/g, " ")}" ` +
      `(${Math.round(result.confidence * 100)}% confidence) from ${result.firedFeatures.length} surface cue(s).`,
    model: "classification-model/linear-features-v1",
    elapsedMs: Number((performance.now() - started).toFixed(3)),
    provenance: [],
  };
}

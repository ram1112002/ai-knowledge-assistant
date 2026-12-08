/**
 * System 1 model #3 — CHOICE.
 *
 * Answers "which of these categories applies?" — e.g. which policy family a
 * question falls under, which governs how the rest of the pipeline is routed
 * and which rules the Boolean model evaluates.
 *
 * Implementation: a centroid/nearest-neighbour classifier. Each option is
 * represented by a term-weight profile built from its own name plus the text of
 * the retrieved passages and rules that belong to it. The question is scored
 * against every profile with weighted term overlap, normalised so that an
 * option backed by more text does not win by volume alone.
 *
 * Abstention is a first-class outcome: if the top two options are within
 * `choiceMinMargin` of each other, the model returns null rather than guessing.
 * A wrong category silently routes the whole answer to the wrong rules, so
 * "I'm not sure which policy this is" is the correct, safer output.
 */
import { config } from "@/lib/config";
import { tokenize } from "@/lib/retrieval/tokenize";
import type { ChoiceDecision, DecisionProvenance } from "@/lib/decisions/types";

export interface ChoiceOption {
  /** Canonical option key, e.g. "merit_scholarship". */
  id: string;
  /** Human label shown in explanations. */
  label: string;
  /** Text that characterises this option (rule names, quotes, passages). */
  corpus: string[];
  provenance?: DecisionProvenance[];
}

export interface ChoiceModelInput {
  taskId: string;
  question: string;
  /** Question text plus any LLM-extracted topics, used as the query. */
  queryText: string;
  options: ChoiceOption[];
}

interface Profile {
  option: ChoiceOption;
  weights: Map<string, number>;
  norm: number;
}

function buildProfile(option: ChoiceOption): Profile {
  const weights = new Map<string, number>();

  const add = (text: string, weight: number) => {
    for (const term of tokenize(text)) {
      weights.set(term, (weights.get(term) ?? 0) + weight);
    }
  };

  // The option's own name is the strongest signal.
  add(option.id.replace(/_/g, " "), 3);
  add(option.label, 3);
  for (const text of option.corpus) add(text, 1);

  // Sublinear damping, then L2 norm for length-independent comparison.
  let norm = 0;
  for (const [term, raw] of weights) {
    const damped = 1 + Math.log(raw);
    weights.set(term, damped);
    norm += damped * damped;
  }

  return { option, weights, norm: Math.sqrt(norm) || 1 };
}

export function runChoiceDecision(input: ChoiceModelInput): ChoiceDecision {
  const started = performance.now();

  if (input.options.length === 0) {
    return {
      kind: "choice",
      taskId: input.taskId,
      question: input.question,
      value: null,
      ranked: [],
      margin: 0,
      abstained: true,
      confidence: 0,
      explanation: "No candidate categories were available to choose between.",
      model: "choice-model/centroid-overlap-v1",
      elapsedMs: Number((performance.now() - started).toFixed(3)),
      provenance: [],
    };
  }

  const profiles = input.options.map(buildProfile);

  // Document frequency across options, so a term present in every option
  // (e.g. "policy") carries little discriminative weight.
  const optionCount = profiles.length;
  const df = new Map<string, number>();
  for (const profile of profiles) {
    for (const term of profile.weights.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  }

  const queryTerms = tokenize(input.queryText);
  const queryTf = new Map<string, number>();
  for (const term of queryTerms) queryTf.set(term, (queryTf.get(term) ?? 0) + 1);

  let queryNorm = 0;
  for (const [, tf] of queryTf) {
    const w = 1 + Math.log(tf);
    queryNorm += w * w;
  }
  queryNorm = Math.sqrt(queryNorm) || 1;

  const scored = profiles.map((profile) => {
    let dot = 0;
    for (const [term, tf] of queryTf) {
      const optionWeight = profile.weights.get(term);
      if (!optionWeight) continue;
      const idf = Math.log(1 + optionCount / (df.get(term) ?? 1));
      dot += (1 + Math.log(tf)) * optionWeight * idf;
    }
    return {
      option: profile.option,
      score: Number((dot / (profile.norm * queryNorm)).toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const top = scored[0]!;
  const runnerUp = scored[1];
  const margin = Number((top.score - (runnerUp?.score ?? 0)).toFixed(4));

  // Abstain when nothing matched at all, or when the top two are too close.
  const noSignal = top.score <= 0.001;
  const tooClose = runnerUp !== undefined && margin < config.decisions.choiceMinMargin;
  const abstained = noSignal || tooClose;

  const ranked = scored.slice(0, 6).map((s) => ({ option: s.option.id, score: s.score }));

  // Confidence: relative separation of the winner from the field.
  const total = scored.reduce((sum, s) => sum + Math.max(0, s.score), 0);
  const share = total > 0 ? top.score / total : 0;
  const confidence = abstained ? Number((share * 0.4).toFixed(3)) : Number(Math.min(0.96, share + margin).toFixed(3));

  return {
    kind: "choice",
    taskId: input.taskId,
    question: input.question,
    value: abstained ? null : top.option.id,
    ranked,
    margin,
    abstained,
    confidence,
    explanation: abstained
      ? noSignal
        ? "None of the available categories matched the question's vocabulary."
        : `Too close to call between "${top.option.label}" and "${runnerUp?.option.label}" (margin ${margin}); abstaining rather than guessing.`
      : `Selected "${top.option.label}" ahead of ${
          runnerUp ? `"${runnerUp.option.label}"` : "the alternatives"
        } by a margin of ${margin}.`,
    model: "choice-model/centroid-overlap-v1",
    elapsedMs: Number((performance.now() - started).toFixed(3)),
    provenance: abstained ? [] : (top.option.provenance ?? []),
  };
}

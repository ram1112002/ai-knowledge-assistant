/**
 * Offline fallback provider.
 *
 * Purpose: `npm install && npm run setup && npm run dev` must produce a working
 * end-to-end demo with no API key, and a transient provider outage must degrade
 * rather than 500. This provider therefore implements the same interface with
 * deterministic logic:
 *
 *   understand()      — pattern-based fact extraction + the same feature-based
 *                       classifier the System 1 classification model uses, then
 *                       rule-category matching to propose decision tasks.
 *   generateAnswer()  — extractive/template answer assembled from the evidence
 *                       passages and the decision outcomes. No invention.
 *   extractRules()    — regex extraction of numeric thresholds and explicit
 *                       requirements from policy prose.
 *
 * It is intentionally honest about its limits: answers are extractive rather
 * than fluent, and `isLive` is false so the UI and the trace can say so.
 */
import {
  type ExtractedFact,
  type ExtractedRule,
  type DecisionTask,
  type GeneratedAnswer,
  type LlmProvider,
  type LlmUsage,
  type Understanding,
} from "@/lib/llm/types";
import { classifyQuestion } from "@/lib/decisions/classification-model";

const NUMBER_WORDS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

interface FactPattern {
  key: string;
  patterns: RegExp[];
  cast: (m: RegExpMatchArray) => string | number | boolean;
}

/**
 * Fact patterns cover the vocabulary used by the bundled sample data plus the
 * common shapes of self-descriptive statements. A live LLM generalises far beyond this;
 * the list exists so the offline demo exercises real decisions.
 */
const FACT_PATTERNS: FactPattern[] = [
  {
    key: "gpa",
    patterns: [
      /\b(?:gpa|grade\s*point\s*average|cgpa)\s*(?:of|is|:|=)?\s*([0-4](?:\.\d{1,2})?)\b/i,
      /\b([0-4]\.\d{1,2})\s*(?:gpa|grade\s*point)/i,
    ],
    cast: (m) => Number.parseFloat(m[1]!),
  },
  {
    key: "year_of_study",
    patterns: [
      /\b(?:in\s+(?:my|the)\s+)?(first|second|third|fourth|fifth)[-\s]?year\b/i,
      /\byear\s*(?:of\s*study\s*)?(?:is\s*)?([1-6])\b/i,
      /\b([1-6])(?:st|nd|rd|th)[-\s]?year\b/i,
    ],
    cast: (m) => {
      const raw = m[1]!.toLowerCase();
      return NUMBER_WORDS[raw] ?? Number.parseInt(raw, 10);
    },
  },
  {
    key: "credits_completed",
    patterns: [/\b(\d{1,3})\s*credits?\b/i],
    cast: (m) => Number.parseInt(m[1]!, 10),
  },
  {
    key: "has_sports_scholarship",
    patterns: [
      /\b(?:i|already)\s*(?:have|hold|receive|am\s+receiving|'ve\s+got)\b[^.?!]{0,40}\bsports?\s+(?:scholarship|award|bursary)/i,
      /\bsports?\s+scholarship\b[^.?!]{0,30}\b(?:already|currently)\b/i,
      // "a second-year student WITH a 3.8 GPA and a sports scholarship".
      // Three details, each there for a reason:
      //   - \bwith\b cannot match inside "without", so the negative pattern
      //     below still wins for "without a sports scholarship";
      //   - the gap class allows a decimal point, because "3.8" sits between
      //     "with" and "sports scholarship", but still refuses to run across a
      //     real sentence boundary;
      //   - the lookbehind rejects comparison framing ("compare it with a
      //     sports scholarship"), which mentions the award without the visitor
      //     claiming to hold one.
      /(?<!\b(?:compare|compared|comparing|versus|vs|against|difference|differs)\b[^.?!]{0,30})\bwith\b(?:[^.?!]|\.(?=\d)){0,40}\ba\s+sports?\s+(?:scholarship|award|bursary)/i,
    ],
    cast: () => true,
  },
  {
    key: "has_sports_scholarship",
    patterns: [
      /\b(?:no|don'?t\s+have|do\s+not\s+have|without)\b[^.?!]{0,30}\bsports?\s+scholarship/i,
    ],
    cast: () => false,
  },
  {
    key: "has_disciplinary_record",
    patterns: [
      /\b(?:i\s+)?(?:have|had)\b[^.?!]{0,30}\bdisciplinary\b/i,
      /\bacademic\s+misconduct\b/i,
    ],
    cast: () => true,
  },
  {
    key: "has_disciplinary_record",
    patterns: [/\b(?:no|clean|without)\b[^.?!]{0,20}\bdisciplinary\b/i],
    cast: () => false,
  },
  {
    key: "is_international_student",
    patterns: [/\binternational\s+student\b/i, /\bon\s+a\s+student\s+visa\b/i],
    cast: () => true,
  },
  {
    key: "is_full_time",
    patterns: [/\bfull[-\s]?time\b/i],
    cast: () => true,
  },
  {
    key: "is_full_time",
    patterns: [/\bpart[-\s]?time\b/i],
    cast: () => false,
  },
  {
    key: "days_since_delivery",
    patterns: [
      /\b(\d{1,3})\s*days?\s*(?:ago|since|after)\b/i,
      /\bdelivered\s*(\d{1,3})\s*days?\b/i,
    ],
    cast: (m) => Number.parseInt(m[1]!, 10),
  },
  {
    key: "order_value",
    patterns: [
      /[$£€]\s*([\d,]+(?:\.\d{2})?)/,
      /\b([\d,]+(?:\.\d{2})?)\s*(?:dollars|usd|pounds|eur)\b/i,
    ],
    cast: (m) => Number.parseFloat(m[1]!.replace(/,/g, "")),
  },
  {
    key: "shipment_weight_kg",
    patterns: [/\b([\d.]+)\s*(?:kg|kilograms?)\b/i],
    cast: (m) => Number.parseFloat(m[1]!),
  },
  {
    key: "is_damaged",
    patterns: [/\b(?:damaged|broken|crushed|arrived\s+damaged)\b/i],
    cast: () => true,
  },
  {
    key: "has_original_packaging",
    patterns: [/\boriginal\s+packaging\b/i],
    cast: () => true,
  },
  {
    key: "is_hazardous",
    patterns: [/\b(?:hazardous|dangerous\s+goods|flammable|lithium)\b/i],
    cast: () => true,
  },
  {
    key: "trip_duration_nights",
    patterns: [/\b(\d{1,2})\s*nights?\b/i],
    cast: (m) => Number.parseInt(m[1]!, 10),
  },
  {
    key: "is_international_trip",
    patterns: [/\binternational\s+(?:trip|travel|flight)\b/i, /\boverseas\b/i],
    cast: () => true,
  },
];

const STOP = new Set([
  "what", "when", "where", "which", "who", "whom", "whose", "why", "how", "does",
  "do", "did", "can", "could", "should", "would", "will", "is", "are", "am", "the",
  "a", "an", "and", "or", "for", "of", "to", "in", "on", "my", "i", "me", "we",
  "our", "you", "your", "it", "this", "that", "with", "if", "any", "there", "be",
  "have", "has", "get", "about", "from", "as", "at", "by", "was", "were", "been",
]);

/**
 * Isolates the part of the utterance that is actually ASKING something, as
 * opposed to the part describing the visitor's situation.
 *
 * This matters for routing. In "I have a 3.8 GPA and a sports scholarship —
 * am I eligible for the merit scholarship?", the words "sports scholarship"
 * are a stated FACT, not the subject of the question. Matching rule categories
 * against the whole utterance would evaluate sports-scholarship eligibility
 * too, and drag an unrelated "unknown" into the combined verdict.
 */
function askClauses(question: string): string[] {
  const sentences = question
    .split(/(?<=[.!?])\s+|\s+[\u2014\u2013-]{1,2}\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const interrogative =
    /\?|^\s*(?:what|which|who|when|where|why|how|can|could|do|does|did|am|are|is|will|would|should|may|must)\b/i;

  // Prefer the sentences that are questions; fall back to the last sentence.
  let asking = sentences.filter((s) => interrogative.test(s));
  if (asking.length === 0) asking = sentences.slice(-1);
  if (asking.length === 0) asking = [question];

  // Split each question into its coordinate clauses, so "can I return it and
  // claim for the damage?" yields two independently routable asks.
  const clauses: string[] = [];
  for (const sentence of asking) {
    const parts = sentence
      .split(/\s*,\s*|\s+\b(?:and|or|also|plus|as\s+well\s+as)\b\s+/i)
      .map((p) => p.trim())
      .filter((p) => p.length > 2);
    clauses.push(...(parts.length > 0 ? parts : [sentence]));
  }

  return clauses;
}

/**
 * Ranks rule categories by vocabulary overlap with a piece of text.
 *
 * Overlap is weighted by how DISTINCTIVE each word of a category name is
 * within this tenant's own set of categories — the same inverse-document-
 * frequency idea the retriever uses, applied to a very small vocabulary.
 *
 * Unweighted overlap gets "can I get the merit award?" wrong. `merit_scholarship`
 * and `entrance_award` each match exactly one of their two words, tie at 0.5,
 * and the tie is broken by list order — so the student asking about the merit
 * award can be told they failed the entrance award's first-year condition.
 * Weighting fixes it for the right reason: "scholarship" is shared by several
 * categories and carries little information, while "merit" belongs to one, so
 * hitting "merit" is worth more than hitting "award" and missing "entrance".
 */
function matchCategories(
  text: string,
  categories: string[],
): Array<{ category: string; coverage: number; hits: number }> {
  const lower = text.toLowerCase();
  const textTerms = new Set(keywords(text, 40));

  // How many categories use each word.
  const wordsOf = (category: string) =>
    category.split(/[_\s-]+/).filter((w) => w.length > 2);
  const categoryFrequency = new Map<string, number>();
  for (const category of categories) {
    for (const word of new Set(wordsOf(category))) {
      categoryFrequency.set(word, (categoryFrequency.get(word) ?? 0) + 1);
    }
  }
  const weightOf = (word: string) =>
    Math.log(1 + categories.length / (categoryFrequency.get(word) ?? 1));

  return categories
    .map((category) => {
      const words = wordsOf(category);
      const matched = words.filter(
        (w) =>
          lower.includes(w.toLowerCase()) ||
          [...textTerms].some((t) => t.startsWith(w.slice(0, 5)) || w.startsWith(t.slice(0, 5))),
      );
      const total = words.reduce((sum, w) => sum + weightOf(w), 0);
      const found = matched.reduce((sum, w) => sum + weightOf(w), 0);
      return {
        category,
        hits: matched.length,
        coverage: total > 0 ? found / total : 0,
      };
    })
    .filter((m) => m.hits > 0)
    .sort((a, b) => b.coverage - a.coverage || b.hits - a.hits);
}

function keywords(text: string, limit = 8): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []) {
    if (STOP.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
    if (out.length >= limit) break;
  }
  return out;
}

export class HeuristicProvider implements LlmProvider {
  readonly name = "heuristic-offline";
  readonly isLive = false;
  private calls = 0;

  usage(): LlmUsage {
    return { calls: this.calls, inputTokens: 0, outputTokens: 0 };
  }

  async understand(input: {
    question: string;
    orgName: string;
    availableRuleCategories: string[];
    documentTitles: string[];
  }): Promise<Understanding> {
    this.calls += 1;
    const question = input.question;

    // ---- facts ------------------------------------------------------------
    const facts: ExtractedFact[] = [];
    const takenKeys = new Set<string>();
    for (const fp of FACT_PATTERNS) {
      if (takenKeys.has(fp.key)) continue;
      for (const pattern of fp.patterns) {
        const m = question.match(pattern);
        if (!m) continue;
        facts.push({ key: fp.key, value: fp.cast(m), evidence: m[0]!.trim().slice(0, 240) });
        takenKeys.add(fp.key);
        break;
      }
    }

    // ---- type (reuses the deterministic System 1 classifier) --------------
    const classification = classifyQuestion(question);
    const questionType = classification.label;

    // ---- topics and retrieval queries ------------------------------------
    const topics = keywords(question, 6);
    const retrievalQueries: string[] = [];
    if (topics.length >= 2) retrievalQueries.push(topics.slice(0, 5).join(" "));
    if (topics.length >= 4) retrievalQueries.push(topics.slice(0, 3).join(" "));

    // Route each ASK CLAUSE to its own rule category. A question with two
    // independent asks ("can I return it and claim for the damage?") therefore
    // produces two independent boolean decisions, which is the behaviour the
    // pipeline is built around.
    const clauses = askClauses(question);
    const routed: Array<{ category: string; coverage: number; hits: number }> = [];
    const seenCategories = new Set<string>();

    for (const clause of clauses) {
      const best = matchCategories(clause, input.availableRuleCategories)[0];
      if (!best || best.coverage < 0.5 || seenCategories.has(best.category)) continue;
      seenCategories.add(best.category);
      routed.push(best);
    }

    // If no clause matched cleanly, fall back to the whole utterance.
    if (routed.length === 0) {
      const best = matchCategories(question, input.availableRuleCategories)[0];
      if (best) {
        routed.push(best);
        seenCategories.add(best.category);
      }
    }

    const matchedCategories = routed.slice(0, 3);
    for (const m of matchedCategories) {
      retrievalQueries.push(m.category.replace(/_/g, " "));
    }

    // ---- decision tasks ---------------------------------------------------
    const decisionTasks: DecisionTask[] = [
      {
        id: "route",
        type: "classification",
        question: "What kind of question is this, and how should it be handled?",
        ruleCategory: "",
        options: [],
        retrievalQuery: "",
      },
    ];

    if (input.availableRuleCategories.length > 0) {
      decisionTasks.push({
        id: "which_policy",
        type: "choice",
        question: "Which policy category governs this question?",
        ruleCategory: "",
        options: input.availableRuleCategories.slice(0, 12),
        retrievalQuery: topics.slice(0, 4).join(" "),
      });
    }

    const needsDecision =
      questionType === "eligibility" ||
      (facts.length > 0 && matchedCategories.length > 0);

    if (needsDecision && matchedCategories.length > 0) {
      // One boolean decision per routed category. These are independent by
      // construction, so the pipeline evaluates them concurrently.
      for (const [i, match] of matchedCategories.entries()) {
        const readable = match.category.replace(/_/g, " ");
        decisionTasks.push({
          id: matchedCategories.length === 1 ? "eligible" : `eligible_${i + 1}`,
          type: "boolean",
          question: `Do the stated circumstances satisfy the ${readable} requirements?`,
          ruleCategory: match.category,
          options: [],
          retrievalQuery: readable,
        });
      }

      // A single score decision, on the best-matching category.
      const primary = matchedCategories[0]!.category;
      decisionTasks.push({
        id: "support",
        type: "score",
        question: `How strongly do the ${primary.replace(/_/g, " ")} rules support this outcome?`,
        ruleCategory: primary,
        options: [],
        retrievalQuery: primary.replace(/_/g, " "),
      });
    }

    return {
      questionType,
      intent: `Visitor is asking about ${topics.slice(0, 4).join(", ") || "the knowledge base"}.`,
      topics,
      facts,
      decisionTasks,
      retrievalQueries: [...new Set(retrievalQueries)].slice(0, 4),
      needsMoreInfo: false,
      missingInfo: [],
    };
  }

  async generateAnswer(input: {
    question: string;
    evidence: Array<{ index: number; source: string; page: string; heading: string; text: string }>;
    decisionSummary: string;
    outcome: "answered" | "no_knowledge" | "needs_human";
  }): Promise<GeneratedAnswer> {
    this.calls += 1;

    if (input.outcome === "no_knowledge" || input.evidence.length === 0) {
      return {
        answer:
          "I could not find anything in this organization's knowledge base that answers that. " +
          "I only answer from the documents that have been uploaded here, so I would rather tell you " +
          "I do not know than guess.",
        citedEvidence: [],
        insufficientEvidence: true,
        followUp: "",
      };
    }

    // Extractive answer: the most relevant sentences from the top passages,
    // plus the decision outcomes verbatim. Nothing is invented.
    const sentences: string[] = [];
    const queryTerms = new Set(keywords(input.question, 12));

    for (const passage of input.evidence.slice(0, 3)) {
      const candidates = passage.text.match(/[^.!?\n]+[.!?]?/g) ?? [];
      const scored = candidates
        .map((s) => {
          const terms = keywords(s, 30);
          const overlap = terms.filter((t) => queryTerms.has(t)).length;
          return { s: s.trim(), overlap };
        })
        .filter((c) => c.s.length > 30 && c.overlap > 0)
        .sort((a, b) => b.overlap - a.overlap);

      for (const c of scored.slice(0, 2)) sentences.push(c.s);
      if (sentences.length >= 4) break;
    }

    const body =
      sentences.length > 0
        ? sentences.join(" ")
        : input.evidence[0]!.text.slice(0, 500);

    const parts = [
      "Here is what the knowledge base says:",
      "",
      body,
    ];

    if (input.decisionSummary.trim()) {
      parts.push("", "Assessment of your situation:", input.decisionSummary.trim());
    }

    parts.push(
      "",
      "_(This answer was assembled by the offline fallback, which quotes the documents directly rather than rewriting them. " +
        "Set ANTHROPIC_API_KEY for fluent, fully-synthesised answers.)_",
    );

    return {
      answer: parts.join("\n"),
      citedEvidence: input.evidence.slice(0, 3).map((e) => e.index),
      insufficientEvidence: false,
      followUp: "",
    };
  }

  async extractRules(input: {
    filename: string;
    passages: Array<{ page: number; heading: string; text: string }>;
  }): Promise<ExtractedRule[]> {
    this.calls += 1;
    const rules: ExtractedRule[] = [];

    const category = input.filename
      .replace(/\.pdf$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");

    for (const passage of input.passages) {
      // Minimum numeric threshold: "GPA of at least 3.5", "minimum 24 credits".
      const gpa = passage.text.match(
        /\b(?:minimum|at\s+least|no\s+less\s+than)\s+(?:a\s+)?(?:cumulative\s+)?(?:gpa|grade\s*point\s*average)\s*(?:of\s*)?([0-4](?:\.\d{1,2})?)/i,
      );
      if (gpa) {
        rules.push({
          name: `Minimum GPA ${gpa[1]}`,
          category,
          decisionType: "boolean",
          combinator: "all",
          conditions: [
            {
              fact: "gpa",
              op: "gte",
              value: Number.parseFloat(gpa[1]!),
              label: `Cumulative GPA of at least ${gpa[1]}`,
            },
          ],
          sourcePage: passage.page,
          sourceQuote: gpa[0]!.slice(0, 400),
          weight: 1,
        });
      }

      const days = passage.text.match(
        /\bwithin\s+(\d{1,3})\s+(?:calendar\s+)?days\b/i,
      );
      if (days) {
        rules.push({
          name: `Within ${days[1]} days`,
          category,
          decisionType: "boolean",
          combinator: "all",
          conditions: [
            {
              fact: "days_since_delivery",
              op: "lte",
              value: Number.parseInt(days[1]!, 10),
              label: `Claim raised within ${days[1]} days`,
            },
          ],
          sourcePage: passage.page,
          sourceQuote: days[0]!.slice(0, 400),
          weight: 1,
        });
      }
    }

    // De-duplicate by name within a category.
    const seen = new Set<string>();
    return rules.filter((r) => {
      const key = `${r.category}:${r.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}

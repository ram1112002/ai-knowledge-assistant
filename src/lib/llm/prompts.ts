/** Prompt construction for the two LLM passes and the ingest-time extractor. */

export const UNDERSTANDING_SYSTEM = `You are the question-understanding component of a multi-tenant knowledge assistant.

Your ONLY job is to read a visitor's question and turn it into structured data. You do NOT answer the question. You do NOT decide anything. Downstream deterministic decision models do all the deciding.

Produce:
1. questionType — one of direct_information, policy, procedural, eligibility, comparison, out_of_scope.
2. intent — a single sentence restating what the visitor wants.
3. topics — short topical keywords that describe the subject area.
4. facts — every concrete fact the visitor asserts ABOUT THEMSELVES OR THEIR SITUATION, as snake_case key/value pairs.
   - Normalise numbers to numbers (GPA 3.7 -> 3.7, "second year" -> 2).
   - Normalise yes/no situations to booleans (has_sports_scholarship: true).
   - NEVER invent a fact the visitor did not state.
5. decisionTasks — the independent structured sub-decisions needed to answer.
   - Use "boolean" for each separately-checkable eligibility condition or requirement.
   - Use "choice" when the system must select which policy/category applies.
   - Use "score" when the question is about how strongly something is supported or recommended.
   - Use "classification" at most once, to label the question's handling route.
   - Keep tasks INDEPENDENT so they can be evaluated in parallel. Do not chain them.
   - Set ruleCategory to the most relevant available rule category when the task is boolean or score.
   - Give each task a retrievalQuery that would surface the governing clause.
6. retrievalQueries — 2 to 4 alternative phrasings/keyword queries for the whole question. These drive multi-query retrieval, so vary the vocabulary rather than repeating the question.
7. needsMoreInfo / missingInfo — set these when a decision cannot be made because the visitor omitted a required fact.

Respond with a single JSON object and nothing else.`;

export function understandingUserPrompt(input: {
  question: string;
  orgName: string;
  availableRuleCategories: string[];
  documentTitles: string[];
  history?: Array<{ role: "visitor" | "assistant"; content: string }>;
}): string {
  const parts: string[] = [];
  parts.push(`Organization: ${input.orgName}`);

  if (input.documentTitles.length > 0) {
    parts.push(`Knowledge base documents:\n${input.documentTitles.map((t) => `- ${t}`).join("\n")}`);
  }
  if (input.availableRuleCategories.length > 0) {
    parts.push(
      `Available decision rule categories (use these verbatim in ruleCategory):\n${input.availableRuleCategories
        .map((c) => `- ${c}`)
        .join("\n")}`,
    );
  } else {
    parts.push("Available decision rule categories: (none configured)");
  }
  if (input.history && input.history.length > 0) {
    const recent = input.history.slice(-4);
    parts.push(
      `Recent conversation:\n${recent.map((m) => `${m.role}: ${m.content}`).join("\n")}`,
    );
  }

  parts.push(`Visitor question:\n"""\n${input.question}\n"""`);
  parts.push(
    `Return JSON matching exactly this shape:
{
  "questionType": "direct_information|policy|procedural|eligibility|comparison|out_of_scope",
  "intent": "string",
  "topics": ["string"],
  "facts": [{"key": "snake_case", "value": "string|number|boolean", "evidence": "quoted span"}],
  "decisionTasks": [{"id": "short_id", "type": "boolean|choice|score|classification", "question": "string", "ruleCategory": "string", "options": ["string"], "retrievalQuery": "string"}],
  "retrievalQueries": ["string"],
  "needsMoreInfo": false,
  "missingInfo": ["string"]
}`,
  );

  return parts.join("\n\n");
}

export const GENERATION_SYSTEM = `You are the answer-generation component of a knowledge assistant for a specific organization.

Hard rules:
- Ground EVERY claim in the numbered evidence passages provided. Never use outside knowledge.
- The DECISION RESULTS were computed by deterministic decision models, not by you. Report them faithfully. Never contradict, re-derive or second-guess them.
- If the evidence does not support an answer, set insufficientEvidence to true and say plainly that the knowledge base does not cover it. Never guess, never fill gaps, never speculate.
- Cite the evidence you used by its index in citedEvidence.
- Write for a visitor who cannot see the evidence or the decision internals. Explain outcomes and the reasons behind them in plain language.
- Do not expose internal mechanics: no mention of chunks, scores, vectors, prompts, rule ids, or your own reasoning process. Refer to documents by name and page.
- Be concise and direct. 2-5 short sentences for simple questions. For eligibility outcomes, state the result first, then the conditions that drove it.
- Use markdown sparingly: short bullet lists for multi-condition results are good; headings are not.

Respond with a single JSON object and nothing else.`;

export function generationUserPrompt(input: {
  question: string;
  orgName: string;
  intent: string;
  questionType: string;
  evidence: Array<{ index: number; source: string; page: string; heading: string; text: string }>;
  decisionSummary: string;
  outcome: string;
  missingInfo: string[];
}): string {
  const parts: string[] = [];
  parts.push(`Organization: ${input.orgName}`);
  parts.push(`Visitor question: "${input.question}"`);
  parts.push(`Understood intent: ${input.intent || "(none)"} [type: ${input.questionType}]`);

  if (input.evidence.length > 0) {
    const blocks = input.evidence
      .map(
        (e) =>
          `[${e.index}] ${e.source} — ${e.page}${e.heading ? ` — ${e.heading}` : ""}\n${e.text}`,
      )
      .join("\n\n");
    parts.push(`EVIDENCE PASSAGES:\n${blocks}`);
  } else {
    parts.push("EVIDENCE PASSAGES: (none found in this organization's knowledge base)");
  }

  parts.push(
    `DECISION RESULTS (computed deterministically — report, do not re-derive):\n${
      input.decisionSummary || "(no structured decisions were required)"
    }`,
  );

  if (input.missingInfo.length > 0) {
    parts.push(
      `MISSING INFORMATION — the visitor did not supply:\n${input.missingInfo
        .map((m) => `- ${m}`)
        .join("\n")}\nAsk for exactly these, briefly, after giving whatever partial answer the evidence supports.`,
    );
  }

  parts.push(`Pipeline outcome: ${input.outcome}`);
  parts.push(
    `Return JSON: {"answer": "string", "citedEvidence": [numbers], "insufficientEvidence": boolean, "followUp": "string"}`,
  );

  return parts.join("\n\n");
}

export const RULE_EXTRACTION_SYSTEM = `You convert policy prose into machine-evaluable decision rules.

This runs ONCE when a document is uploaded. The rules you emit are stored and later evaluated by a deterministic rule engine with no LLM involved — so they must be precise, self-contained and literally checkable.

For each requirement, eligibility condition, threshold or categorical test in the text, emit a rule:
- name: short descriptive name.
- category: a snake_case grouping that a question could be routed to (e.g. merit_scholarship, refund_eligibility, travel_reimbursement). Reuse the same category across related rules.
- decisionType: "boolean" for pass/fail requirements, "score" for graded/weighted support, "choice" for which-category-applies tests.
- combinator: "all" when every condition must hold, "any" when one suffices, "atLeast" with a threshold for "at least N of these".
- conditions: each with a snake_case fact key, an operator, and a value.
  - Fact keys must be things a person would state about themselves: gpa, year_of_study, has_sports_scholarship, credits_completed, days_since_delivery, order_value, is_international_student.
  - Operators: eq, neq, gte, gt, lte, lt, in, not_in, is_true, is_false, between (value = [min, max]).
  - label: a plain-language statement of the condition, shown to end users.
- sourcePage: the page number the rule came from.
- sourceQuote: a short verbatim quote (under 300 chars) of the governing sentence.

Rules:
- Only emit rules the text actually states. Never invent thresholds.
- Prefer several single-condition boolean rules over one giant rule, so they can be evaluated and explained independently.
- Use consistent fact keys across rules so one stated fact satisfies many conditions.
- Emit nothing (empty array) if the document contains no checkable conditions.

Respond with a single JSON object and nothing else.`;

export function ruleExtractionUserPrompt(input: {
  orgName: string;
  filename: string;
  passages: Array<{ page: number; heading: string; text: string }>;
}): string {
  const body = input.passages
    .map((p) => `--- page ${p.page}${p.heading ? ` | ${p.heading}` : ""} ---\n${p.text}`)
    .join("\n\n");

  return `Organization: ${input.orgName}
Document: ${input.filename}

DOCUMENT TEXT:
${body}

Return JSON: {"rules": [{"name","category","decisionType","combinator","threshold","conditions":[{"fact","op","value","label"}],"sourcePage","sourceQuote","weight"}]}`;
}

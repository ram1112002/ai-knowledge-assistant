/**
 * Anthropic Claude provider.
 *
 * Two different models are used on purpose:
 *   - understanding/decomposition → a small fast model (structured JSON only)
 *   - answer generation           → a stronger model (prose quality matters)
 *
 * Both calls are forced into JSON via a prefilled assistant turn, validated
 * with zod, and retried on transport/parse failure. A permanent failure throws
 * an AppError the pipeline catches, so a provider outage degrades to the
 * offline provider instead of 500-ing.
 */
import Anthropic from "@anthropic-ai/sdk";
import { config } from "@/lib/config";
import { AppError } from "@/lib/util/errors";
import {
  GeneratedAnswerSchema,
  RuleExtractionSchema,
  UnderstandingSchema,
  type ExtractedRule,
  type GeneratedAnswer,
  type LlmProvider,
  type LlmUsage,
  type Understanding,
} from "@/lib/llm/types";
import {
  GENERATION_SYSTEM,
  RULE_EXTRACTION_SYSTEM,
  UNDERSTANDING_SYSTEM,
  generationUserPrompt,
  ruleExtractionUserPrompt,
  understandingUserPrompt,
} from "@/lib/llm/prompts";

/** Extracts the first complete JSON object from a model response. */
function extractJson(text: string): unknown {
  const trimmed = text.trim();

  // Strip a markdown fence if the model added one despite instructions.
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  const body = fenced ? fenced[1]! : trimmed;

  try {
    return JSON.parse(body);
  } catch {
    // Fall back to brace matching, which survives trailing prose.
    const start = body.indexOf("{");
    if (start === -1) throw new Error("no JSON object in response");
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < body.length; i += 1) {
      const ch = body[i]!;
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) return JSON.parse(body.slice(start, i + 1));
      }
    }
    throw new Error("unbalanced JSON in response");
  }
}

export class AnthropicProvider implements LlmProvider {
  readonly name: string;
  readonly isLive = true;

  private readonly client: Anthropic;
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;

  constructor(apiKey: string) {
    this.client = new Anthropic({
      apiKey,
      ...(config.llm.baseUrl ? { baseURL: config.llm.baseUrl } : {}),
      maxRetries: 0, // retries are handled here, around JSON validation too
      timeout: config.llm.timeoutMs,
    });
    this.name = `anthropic:${config.llm.understandingModel}+${config.llm.generationModel}`;
  }

  usage(): LlmUsage {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens };
  }

  /** One JSON-constrained completion, validated and retried. */
  private async json<T>(opts: {
    model: string;
    system: string;
    user: string;
    maxTokens: number;
    parse: (value: unknown) => T;
    label: string;
  }): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= config.llm.maxRetries; attempt += 1) {
      try {
        this.calls += 1;
        const response = await this.client.messages.create({
          model: opts.model,
          max_tokens: opts.maxTokens,
          temperature: 0, // structured output: determinism over variety
          system: opts.system,
          messages: [
            { role: "user", content: opts.user },
            // Prefill forces the response to begin as a JSON object.
            { role: "assistant", content: "{" },
          ],
        });

        this.inputTokens += response.usage?.input_tokens ?? 0;
        this.outputTokens += response.usage?.output_tokens ?? 0;

        const text = response.content
          .filter((block): block is Anthropic.TextBlock => block.type === "text")
          .map((block) => block.text)
          .join("");

        // Re-attach the prefilled brace.
        return opts.parse(extractJson(`{${text}`));
      } catch (e) {
        lastError = e;
        if (attempt < config.llm.maxRetries) {
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
      }
    }

    throw new AppError(
      "LLM_UNAVAILABLE",
      `The language model could not complete the ${opts.label} step.`,
      503,
      { cause: lastError instanceof Error ? lastError.message : String(lastError) },
    );
  }

  async understand(input: Parameters<LlmProvider["understand"]>[0]): Promise<Understanding> {
    return this.json({
      model: config.llm.understandingModel,
      system: UNDERSTANDING_SYSTEM,
      user: understandingUserPrompt(input),
      maxTokens: 2000,
      label: "question understanding",
      parse: (value) => UnderstandingSchema.parse(value),
    });
  }

  async generateAnswer(
    input: Parameters<LlmProvider["generateAnswer"]>[0],
  ): Promise<GeneratedAnswer> {
    return this.json({
      model: config.llm.generationModel,
      system: GENERATION_SYSTEM,
      user: generationUserPrompt({
        question: input.question,
        orgName: input.orgName,
        intent: input.understanding.intent,
        questionType: input.understanding.questionType,
        evidence: input.evidence,
        decisionSummary: input.decisionSummary,
        outcome: input.outcome,
        missingInfo: input.understanding.missingInfo,
      }),
      maxTokens: 1400,
      label: "answer generation",
      parse: (value) => GeneratedAnswerSchema.parse(value),
    });
  }

  async extractRules(
    input: Parameters<LlmProvider["extractRules"]>[0],
  ): Promise<ExtractedRule[]> {
    const result = await this.json({
      model: config.llm.extractionModel,
      system: RULE_EXTRACTION_SYSTEM,
      user: ruleExtractionUserPrompt(input),
      maxTokens: 6000,
      label: "rule extraction",
      parse: (value) => RuleExtractionSchema.parse(value),
    });
    return result.rules;
  }
}

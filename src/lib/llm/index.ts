import { config } from "@/lib/config";
import { AnthropicProvider } from "@/lib/llm/anthropic-provider";
import { HeuristicProvider } from "@/lib/llm/heuristic-provider";
import type { LlmProvider } from "@/lib/llm/types";

let cached: LlmProvider | null = null;

/**
 * Resolves the active provider.
 *
 *   LLM_PROVIDER=anthropic → require a key, fail loudly if missing
 *   LLM_PROVIDER=mock      → always the deterministic offline provider
 *   LLM_PROVIDER=auto      → Anthropic when a key is present, else offline
 */
export function getLlm(): LlmProvider {
  if (cached) return cached;

  const { provider, apiKey } = config.llm;

  if (provider === "mock") {
    cached = new HeuristicProvider();
  } else if (provider === "anthropic") {
    if (!apiKey) {
      throw new Error(
        "LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set. " +
          "Set the key, or use LLM_PROVIDER=auto / mock.",
      );
    }
    cached = new AnthropicProvider(apiKey);
  } else {
    cached = apiKey ? new AnthropicProvider(apiKey) : new HeuristicProvider();
  }

  return cached;
}

/** The deterministic provider, used as the degradation path on live failure. */
export function getFallbackLlm(): LlmProvider {
  return new HeuristicProvider();
}

/** Test seam. */
export function setLlm(provider: LlmProvider | null): void {
  cached = provider;
}

export function llmStatus(): { provider: string; live: boolean } {
  const llm = getLlm();
  return { provider: llm.name, live: llm.isLive };
}

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from "ai";

import { getEnv } from "@/core/env";

// Generation provider (PLAN.md §0, §6.1): one OpenAI-compatible client for both
// sides. Local: Ollama (gpt-oss:20b); hosted: Groq (openai/gpt-oss-20b). Switching
// changes LLM_BASE_URL, LLM_API_KEY and LLM_MODEL only, never this code.

/** The effort level for every call unless the caller passes its own `reasoning`. */
export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";

/**
 * gpt-oss reasoning tokens count toward Groq's daily token quota (PLAN.md §7.1),
 * so effort defaults to low.
 */
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "low";

export interface Llm {
  /** LLM_MODEL as sent to the endpoint, e.g. `gpt-oss:20b`. */
  readonly modelId: string;
  /** Pass to `streamText`/`generateText`. Requests `reasoningEffort` unless the call sets `reasoning`. */
  readonly model: LanguageModel;
  readonly reasoningEffort: ReasoningEffort;
}

/** Fills in `reasoning` (sent as `reasoning_effort`) when a call leaves it unset. */
function reasoningDefault(effort: ReasoningEffort): LanguageModelMiddleware {
  return {
    specificationVersion: "v4",
    transformParams: async ({ params }) => ({ ...params, reasoning: params.reasoning ?? effort }),
  };
}

/** `fetch` is for tests: it lets them inspect the request without the network. */
export function createLlm(options: {
  baseURL: string;
  apiKey: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  fetch?: typeof globalThis.fetch;
}): Llm {
  const { baseURL, apiKey, model, reasoningEffort = DEFAULT_REASONING_EFFORT, fetch } = options;
  const provider = createOpenAICompatible({
    name: "llm",
    baseURL,
    apiKey,
    fetch,
    // Without it, streamed responses carry no token counts.
    includeUsage: true,
  });

  return {
    modelId: model,
    model: wrapLanguageModel({ model: provider.chatModel(model), middleware: reasoningDefault(reasoningEffort) }),
    reasoningEffort,
  };
}

let cached: Llm | undefined;

/** The env-configured LLM (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL). */
export function getLlm(): Llm {
  if (!cached) {
    const env = getEnv();
    cached = createLlm({ baseURL: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL });
  }
  return cached;
}

import { streamText } from "ai";

import { countTokens } from "@/core/ingest/tokens";
import type { Llm } from "@/core/providers/llm";
import { withStep } from "@/core/trace/with-step";

import type { PipelineContext } from "../types";

// generate (PLAN.md §3.2): streamText at temperature 0 with the domain's answer
// prompt. Temperature 0 makes a rerun of the same question give (nearly) the same
// answer, so a change in evals comes from the pipeline, not sampling noise.

export const GENERATE_TEMPERATURE = 0;

/** The user message: the labelled source blocks, then the question. */
export function answerPrompt(contextText: string, question: string): string {
  return `Sources:\n\n${contextText}\n\nQuestion: ${question}`;
}

/**
 * Below this share of our estimate, the provider's input count means the prompt
 * was cut. Our cl100k estimate and gpt-oss's tokenizer differ by ~10%, while
 * Ollama's truncation keeps only about half the context window.
 */
export const TRUNCATION_RATIO = 0.7;

/**
 * A note when the provider counted far fewer input tokens than were sent.
 * Ollama truncates an over-long prompt without an error (it keeps the tail, so
 * the instructions go first), and the answer then looks plausible but ignores them.
 */
export function truncationNote(estimatedTokens: number, reportedTokens: number | undefined): string | undefined {
  if (!reportedTokens || reportedTokens >= estimatedTokens * TRUNCATION_RATIO) return undefined;
  return `provider counted ${reportedTokens} input tokens, ~${estimatedTokens} expected: prompt likely truncated (context window too small?)`;
}

/**
 * Streams the answer, calling `onText` per delta, and returns the full text.
 *
 * The stream is read to the end *inside* withStep, so the step's time covers the
 * whole generation. `streamText` reports provider errors as `error` parts rather
 * than throwing; they're rethrown here, or a failed call would look like an
 * empty answer with status `ok`.
 */
export function generateStep(
  ctx: PipelineContext,
  llm: Llm,
  { contextText, question, onText }: { contextText: string; question: string; onText?: (delta: string) => void },
): Promise<string> {
  return withStep(ctx, "generate", async (step) => {
    const started = performance.now();
    let ttftMs: number | undefined;
    let answer = "";

    const instructions = ctx.domain.prompts.answer;
    const prompt = answerPrompt(contextText, question);
    const estInputTokens = countTokens(instructions) + countTokens(prompt);

    const result = streamText({
      model: llm.model,
      instructions,
      prompt,
      temperature: GENERATE_TEMPERATURE,
      telemetry: { functionId: "generate" },
    });

    for await (const part of result.fullStream) {
      if (part.type === "text-delta") {
        ttftMs ??= performance.now() - started;
        answer += part.text;
        onText?.(part.text);
      } else if (part.type === "error") {
        throw part.error;
      }
    }

    const [usage, finishReason] = await Promise.all([result.totalUsage, result.finishReason]);
    step.usage = {
      model: llm.modelId,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      estCostUsd: 0, // providers/pricing.ts doesn't exist yet
    };
    step.data = {
      model: llm.modelId,
      temperature: GENERATE_TEMPERATURE,
      reasoningEffort: llm.reasoningEffort,
      finishReason,
      answerChars: answer.length,
      estInputTokens,
      ...(ttftMs !== undefined && { ttftMs }),
      ...(usage.outputTokenDetails.reasoningTokens !== undefined && {
        reasoningTokens: usage.outputTokenDetails.reasoningTokens,
      }),
    };
    step.note = truncationNote(estInputTokens, usage.inputTokens);
    return answer;
  });
}

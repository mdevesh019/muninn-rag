import { parseArgs } from "node:util";

import { streamText } from "ai";

import { getLlm } from "@/core/providers/llm";

// pnpm llm:smoke ["<prompt>"]: streams one short reply from the env-configured
// LLM (Ollama locally, Gemini hosted), then prints the model, token counts, time to
// first token and total time. ttft is the first visible text token; gpt-oss
// reasons first, so the gap before it is reasoning time.

const DEFAULT_PROMPT = "In one sentence, what is an SEC Form 10-K?";

async function main() {
  const { positionals } = parseArgs({ allowPositionals: true });
  const prompt = positionals.join(" ").trim() || DEFAULT_PROMPT;

  const llm = getLlm();
  const started = performance.now();
  let firstReasoningMs: number | undefined;
  let firstTextMs: number | undefined;
  let reasoningChars = 0;

  const result = streamText({ model: llm.model, prompt, temperature: 0, maxRetries: 0 });

  for await (const part of result.fullStream) {
    if (part.type === "reasoning-delta") {
      firstReasoningMs ??= performance.now() - started;
      reasoningChars += part.text.length;
    } else if (part.type === "text-delta") {
      firstTextMs ??= performance.now() - started;
      process.stdout.write(part.text);
    } else if (part.type === "error") {
      throw part.error;
    }
  }
  const totalMs = performance.now() - started;
  process.stdout.write("\n\n");

  const usage = await result.totalUsage;
  const ms = (value: number | undefined) => (value === undefined ? "n/a" : `${Math.round(value)}ms`);
  console.log(
    `model=${llm.modelId} in=${usage.inputTokens ?? "?"} out=${usage.outputTokens ?? "?"} ttft=${ms(firstTextMs)} total=${ms(totalMs)}`,
  );
  console.log(
    `reasoning: effort=${llm.reasoningEffort} tokens=${usage.outputTokenDetails.reasoningTokens ?? "n/a"} chars=${reasoningChars} first=${ms(firstReasoningMs)}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

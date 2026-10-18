import { Tiktoken } from "js-tiktoken/lite";
import cl100k_base from "js-tiktoken/ranks/cl100k_base";

// Approximate token counts. cl100k_base is OpenAI's tokenizer, not Gemini's
// or gpt-oss's, so counts are estimates: size budgets with a safety margin.

let encoder: Tiktoken | undefined;

/** Approximate token count of `text` (cl100k_base). */
export function countTokens(text: string): number {
  encoder ??= new Tiktoken(cl100k_base);
  return encoder.encode(text).length;
}

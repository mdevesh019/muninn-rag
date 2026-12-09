import { describe, expect, it, vi } from "vitest";

import { createLlm } from "@/core/providers/llm";

import { pipelineContext } from "../__fixtures__/chunks";
import { answerPrompt, generateStep, truncationNote } from "./generate";

const BASE_URL = "http://localhost:11434/v1";

/** An OpenAI-style chat-completions SSE stream: one chunk per text piece, then usage. */
function sseResponse(pieces: string[], promptTokens = 900): Response {
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    created: 0,
    model: "gpt-oss:20b",
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const events = [
    chunk({ role: "assistant", reasoning: "Thinking." }),
    ...pieces.map((content) => chunk({ content })),
    chunk({}, "stop"),
    { ...chunk({}), choices: [], usage: { prompt_tokens: promptTokens, completion_tokens: 40 } },
  ];
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

function llmWith(fetch: typeof globalThis.fetch) {
  return createLlm({ baseURL: BASE_URL, apiKey: "ollama", model: "gpt-oss:20b", fetch });
}

describe("generateStep", () => {
  it("sends the domain prompt as instructions and the sources + question as the user message", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return sseResponse(["Capex rose [S1]."]);
    });
    const ctx = pipelineContext("Answer only from the sources.");

    await generateStep(ctx, llmWith(fetch), { contextText: "[S1] Header\nBody.", question: "What rose?" });

    expect(bodies[0].messages).toEqual([
      { role: "system", content: "Answer only from the sources." },
      { role: "user", content: answerPrompt("[S1] Header\nBody.", "What rose?") },
    ]);
    expect(answerPrompt("[S1] Header\nBody.", "What rose?")).toBe("Sources:\n\n[S1] Header\nBody.\n\nQuestion: What rose?");
    expect(bodies[0]).toMatchObject({ temperature: 0, reasoning_effort: "low" });
  });

  it("streams deltas to onText, returns the full answer and records usage and data", async () => {
    const fetch = vi.fn(async () => sseResponse(["Capex ", "rose ", "[S1]."]));
    const ctx = pipelineContext();
    const deltas: string[] = [];

    const answer = await generateStep(ctx, llmWith(fetch), {
      contextText: "[S1] x",
      question: "q",
      onText: (d) => deltas.push(d),
    });

    expect(answer).toBe("Capex rose [S1].");
    expect(deltas).toEqual(["Capex ", "rose ", "[S1]."]);
    const [step] = ctx.trace;
    expect(step).toMatchObject({
      name: "generate",
      status: "ok",
      usage: { model: "gpt-oss:20b", inputTokens: 900, outputTokens: 40, estCostUsd: 0 },
      data: { model: "gpt-oss:20b", temperature: 0, reasoningEffort: "low", finishReason: "stop", answerChars: 16 },
    });
    if (step.name !== "generate") throw new Error("expected the generate step");
    expect(step.data?.ttftMs).toBeGreaterThanOrEqual(0);
    expect(step.data?.estInputTokens).toBeGreaterThan(0);
    expect(step.note).toBeUndefined();
  });

  it("notes a likely truncated prompt when the provider counts far fewer input tokens than were sent", async () => {
    // Like Ollama at its 4,096-token default: a ~4,000-token prompt counted as 2,050.
    const fetch = vi.fn(async () => sseResponse(["An answer."], 2_050));
    const ctx = pipelineContext();

    await generateStep(ctx, llmWith(fetch), { contextText: "[S1] word ".repeat(1_300), question: "q" });

    const [step] = ctx.trace;
    expect(step.status).toBe("ok");
    expect(step.note).toMatch(/^provider counted 2050 input tokens, ~\d+ expected: prompt likely truncated/);
  });

  it("rethrows a provider error and records status error, instead of an empty ok answer", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ error: { message: "model 'gpt-oss:20b' not found" } }, { status: 404 }),
    );
    const ctx = pipelineContext();

    await expect(generateStep(ctx, llmWith(fetch), { contextText: "[S1] x", question: "q" })).rejects.toThrow(
      /not found/,
    );

    expect(ctx.trace).toHaveLength(1);
    expect(ctx.trace[0]).toMatchObject({ name: "generate", status: "error" });
    expect(ctx.trace[0].note).toMatch(/not found/);
  });
});

describe("truncationNote", () => {
  it("stays quiet within the tokenizer margin, or when the provider reports no count", () => {
    expect(truncationNote(4_000, 3_700)).toBeUndefined();
    expect(truncationNote(4_000, 2_800)).toBeUndefined(); // exactly 70%
    expect(truncationNote(4_000, undefined)).toBeUndefined();
    expect(truncationNote(4_000, 0)).toBeUndefined();
  });

  it("flags a count below 70% of the estimate", () => {
    expect(truncationNote(4_256, 2_050)).toBe(
      "provider counted 2050 input tokens, ~4256 expected: prompt likely truncated (context window too small?)",
    );
  });
});

import { streamText } from "ai";
import { describe, expect, it, vi } from "vitest";

import { createLlm } from "./llm";

const BASE_URL = "http://localhost:11434/v1";

/** An OpenAI-style chat-completions SSE stream: one chunk per text piece, then usage. */
function sseResponse(pieces: string[], usage: Record<string, unknown>): Response {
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
    { ...chunk({}), choices: [], usage },
  ];
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

function fakeFetch() {
  const bodies: Record<string, unknown>[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return sseResponse(["Hello", " world."], {
      prompt_tokens: 12,
      completion_tokens: 30,
      completion_tokens_details: { reasoning_tokens: 25 },
    });
  });
  return { fetch, bodies };
}

async function drain(result: ReturnType<typeof streamText>) {
  let text = "";
  for await (const piece of result.textStream) text += piece;
  return { text, usage: await result.totalUsage };
}

describe("createLlm", () => {
  it("streams from LLM_BASE_URL with LLM_MODEL, the API key and low reasoning effort", async () => {
    const { fetch, bodies } = fakeFetch();
    const llm = createLlm({ baseURL: BASE_URL, apiKey: "ollama", model: "gpt-oss:20b", fetch });

    const { text, usage } = await drain(streamText({ model: llm.model, prompt: "Hi", temperature: 0 }));

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe(`${BASE_URL}/chat/completions`);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ollama");
    expect(bodies[0]).toMatchObject({
      model: "gpt-oss:20b",
      stream: true,
      stream_options: { include_usage: true },
      reasoning_effort: "low",
      temperature: 0,
    });
    expect(llm.modelId).toBe("gpt-oss:20b");
    expect(llm.reasoningEffort).toBe("low");

    expect(text).toBe("Hello world.");
    expect(usage.inputTokens).toBe(12);
    expect(usage.outputTokens).toBe(30);
    expect(usage.outputTokenDetails.reasoningTokens).toBe(25);
  });

  it("lets a call override the reasoning effort", async () => {
    const { fetch, bodies } = fakeFetch();
    const llm = createLlm({ baseURL: BASE_URL, apiKey: "ollama", model: "gpt-oss:20b", fetch });

    await drain(streamText({ model: llm.model, prompt: "Hi", reasoning: "high" }));

    expect(bodies[0]).toMatchObject({ reasoning_effort: "high" });
  });

  it("works against another OpenAI-compatible host with only different settings (Groq)", async () => {
    const { fetch, bodies } = fakeFetch();
    const llm = createLlm({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "gsk_test",
      model: "openai/gpt-oss-20b",
      fetch,
    });

    await drain(streamText({ model: llm.model, prompt: "Hi" }));

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer gsk_test");
    expect(bodies[0]).toMatchObject({ model: "openai/gpt-oss-20b", reasoning_effort: "low" });
  });
});

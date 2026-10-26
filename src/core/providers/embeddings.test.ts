import { APICallError } from "ai";
import { describe, expect, it, vi } from "vitest";

import { createEmbedder, geminiBatch, providerDelayMs, withRetry, type EmbedBatch } from "./embeddings";

const DIM = 4;

/** A mocked provider: deterministic vectors, and a record of every batch. */
function fakeBatch(dim = DIM) {
  const calls: { texts: string[]; kind: string }[] = [];
  const batch: EmbedBatch = async (texts, kind) => {
    calls.push({ texts, kind });
    return texts.map((text) => Array.from({ length: dim }, (_, i) => text.length + i));
  };
  return { batch, calls };
}

function apiError(statusCode: number, extra: { responseHeaders?: Record<string, string>; responseBody?: string } = {}) {
  return new APICallError({ message: `HTTP ${statusCode}`, url: "https://x", requestBodyValues: {}, statusCode, ...extra });
}

const noWait = { sleep: async () => {}, onRetry: () => {} };

describe("createEmbedder", () => {
  it("splits 250 texts into 3 provider calls of ≤100, keeping order", async () => {
    const { batch, calls } = fakeBatch();
    const embedder = createEmbedder({ model: "m", dim: DIM, batch });
    const texts = Array.from({ length: 250 }, (_, i) => "x".repeat(i + 1));

    const vectors = await embedder.embed(texts, "document");

    expect(calls.map((c) => c.texts.length)).toEqual([100, 100, 50]);
    expect(vectors).toHaveLength(250);
    expect(vectors[249][0]).toBe(250);
  });

  it("throws when the provider returns the wrong dimension", async () => {
    const { batch } = fakeBatch(3072);
    const embedder = createEmbedder({ model: "m", dim: 768, batch });
    await expect(embedder.embed(["a"], "query")).rejects.toThrow("3072-dim embedding, expected EMBEDDING_DIM=768");
  });

  it("throws when the provider returns too few vectors", async () => {
    const embedder = createEmbedder({ model: "m", dim: DIM, batch: async () => [] });
    await expect(embedder.embed(["a", "b"], "query")).rejects.toThrow("returned 0 embeddings for 2 texts");
  });

  it("maps kinds to Gemini task types", () => {
    const embedder = createEmbedder({ model: "m", dim: DIM, batch: fakeBatch().batch });
    expect(embedder.taskType("document")).toBe("RETRIEVAL_DOCUMENT");
    expect(embedder.taskType("query")).toBe("RETRIEVAL_QUERY");
  });

  it("retries a rate-limited batch", async () => {
    const { batch, calls } = fakeBatch();
    const flaky = vi.fn<EmbedBatch>().mockRejectedValueOnce(apiError(429)).mockImplementation(batch);
    const embedder = createEmbedder({ model: "m", dim: DIM, batch: flaky, retry: noWait });

    await expect(embedder.embed(["a"], "query")).resolves.toHaveLength(1);
    expect(flaky).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(1);
  });
});

describe("withRetry", () => {
  it("waits for retry-after, then Gemini's retryDelay, then exponential backoff", async () => {
    const sleep = vi.fn(async () => {});
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(apiError(429, { responseHeaders: { "retry-after": "3" } }))
      .mockRejectedValueOnce(apiError(429, { responseBody: '{"error":{"details":[{"retryDelay": "34s"}]}}' }))
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValue("ok");

    await expect(withRetry(fn, { sleep, onRetry: () => {}, baseDelayMs: 1000 })).resolves.toBe("ok");
    expect(sleep.mock.calls).toEqual([[3000], [34000], [4000]]);
  });

  it("caps the wait at maxDelayMs", async () => {
    const sleep = vi.fn(async () => {});
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(apiError(429, { responseHeaders: { "retry-after": "3600" } }))
      .mockResolvedValue("ok");
    await withRetry(fn, { sleep, onRetry: () => {}, maxDelayMs: 60_000 });
    expect(sleep.mock.calls).toEqual([[60_000]]);
  });

  it("doesn't retry a non-retryable error", async () => {
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(apiError(400));
    await expect(withRetry(fn, noWait)).rejects.toThrow("HTTP 400");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("doesn't retry errors that aren't API errors", async () => {
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("bug"));
    await expect(withRetry(fn, noWait)).rejects.toThrow("bug");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after maxRetries", async () => {
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(apiError(429));
    await expect(withRetry(fn, { ...noWait, maxRetries: 2 })).rejects.toThrow("HTTP 429");
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe("providerDelayMs", () => {
  it("reads an HTTP-date retry-after", () => {
    const date = new Date(Date.now() + 10_000).toUTCString();
    const ms = providerDelayMs(apiError(429, { responseHeaders: { "retry-after": date } }));
    expect(ms).toBeGreaterThan(8_000);
    expect(ms).toBeLessThanOrEqual(10_000);
  });

  it("is undefined when the response gives no delay", () => {
    expect(providerDelayMs(apiError(429))).toBeUndefined();
  });
});

describe("geminiBatch", () => {
  it("sends the task type and output dimensionality for every text", async () => {
    let body: { requests: { taskType: string; outputDimensionality: number; content: unknown }[] } | undefined;
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      const embeddings = body!.requests.map(() => ({ values: Array(DIM).fill(0.5) }));
      return new Response(JSON.stringify({ embeddings }), { headers: { "content-type": "application/json" } });
    });

    const vectors = await geminiBatch("gemini-embedding-001", DIM, "test-key", fetch)(["a", "b"], "document");

    expect(String(fetch.mock.calls[0][0])).toContain("models/gemini-embedding-001:batchEmbedContents");
    expect(body!.requests).toHaveLength(2);
    expect(body!.requests[0]).toMatchObject({ taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: DIM });
    expect(vectors).toEqual([Array(DIM).fill(0.5), Array(DIM).fill(0.5)]);
  });
});

import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createEmbedder, type EmbedBatch } from "@/core/providers/embeddings";

import { cacheKey, embedWithCache, tokenBatches } from "./embed-cache";
import { countTokens } from "./tokens";

const DIM = 4;

/** A mocked provider that records every batch and can fail on a given call. */
function fakeEmbedder({ failOnCall }: { failOnCall?: number } = {}) {
  const calls: string[][] = [];
  const batch: EmbedBatch = async (texts) => {
    calls.push(texts);
    if (calls.length === failOnCall) throw new Error("provider down");
    return texts.map((text) => Array.from({ length: DIM }, (_, i) => text.length + i));
  };
  return { embedder: createEmbedder({ model: "m", dim: DIM, batch, retry: { maxRetries: 0 } }), calls };
}

const texts = (n: number) => Array.from({ length: n }, (_, i) => `text ${i}`);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "embed-cache-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("cacheKey", () => {
  it("changes with the model, dimension, task type and text", () => {
    const base = cacheKey("m", 768, "RETRIEVAL_DOCUMENT", "a");
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(cacheKey("m2", 768, "RETRIEVAL_DOCUMENT", "a")).not.toBe(base);
    expect(cacheKey("m", 1536, "RETRIEVAL_DOCUMENT", "a")).not.toBe(base);
    expect(cacheKey("m", 768, "RETRIEVAL_QUERY", "a")).not.toBe(base);
    expect(cacheKey("m", 768, "RETRIEVAL_DOCUMENT", "b")).not.toBe(base);
  });
});

describe("tokenBatches", () => {
  const id = (t: string) => t;
  const word = "alpha beta gamma delta"; // a few tokens each
  const n = countTokens(word);

  it("cuts at the token budget", () => {
    const batches = tokenBatches(Array<string>(5).fill(word), id, 100, 2 * n);
    expect(batches.map((b) => b.length)).toEqual([2, 2, 1]);
  });

  it("cuts at the text cap", () => {
    expect(tokenBatches(texts(5), id, 2, 1_000).map((b) => b.length)).toEqual([2, 2, 1]);
  });

  it("sends a text over the budget alone and keeps order", () => {
    const big = `${word} `.repeat(10);
    const batches = tokenBatches([word, big, word, word], id, 100, 3 * n);
    expect(batches).toEqual([[word], [big], [word, word]]);
  });

  it("returns no batches for no texts", () => {
    expect(tokenBatches([], id, 100, 10)).toEqual([]);
  });
});

describe("embedWithCache", () => {
  it("embeds 250 misses in 3 calls, then serves them with 0 calls", async () => {
    const { embedder, calls } = fakeEmbedder();

    const cold = await embedWithCache(embedder, texts(250), "document", { dir });
    expect(calls).toHaveLength(3);
    expect(cold).toMatchObject({ hits: 0, embedded: 250 });

    const warm = await embedWithCache(embedder, texts(250), "document", { dir });
    expect(calls).toHaveLength(3);
    expect(warm).toMatchObject({ hits: 250, embedded: 0 });
    expect(warm.vectors).toEqual(cold.vectors);
  });

  it("sends only the misses", async () => {
    const { embedder, calls } = fakeEmbedder();
    await embedWithCache(embedder, ["a", "b"], "document", { dir });

    const result = await embedWithCache(embedder, ["a", "new", "b"], "document", { dir });

    expect(calls[1]).toEqual(["new"]);
    expect(result).toMatchObject({ hits: 2, embedded: 1 });
    expect(result.vectors.map((v) => v[0])).toEqual([1, 3, 1]);
  });

  it("keys on the task type: a cached document vector is a miss for a query", async () => {
    const { embedder, calls } = fakeEmbedder();
    await embedWithCache(embedder, ["a"], "document", { dir });
    await embedWithCache(embedder, ["a"], "query", { dir });
    expect(calls).toHaveLength(2);
  });

  it("embeds duplicate texts once", async () => {
    const { embedder, calls } = fakeEmbedder();
    const result = await embedWithCache(embedder, ["a", "a", "b"], "document", { dir });
    expect(calls).toEqual([["a", "b"]]);
    expect(result.vectors).toHaveLength(3);
    expect(result.embedded).toBe(2);
  });

  it("re-embeds a corrupt entry", async () => {
    const { embedder, calls } = fakeEmbedder();
    await embedWithCache(embedder, ["a"], "document", { dir });
    const key = cacheKey("m", DIM, "RETRIEVAL_DOCUMENT", "a");
    await writeFile(path.join(dir, key.slice(0, 2), `${key}.json`), "[1, 2");

    const result = await embedWithCache(embedder, ["a"], "document", { dir });
    expect(calls).toHaveLength(2);
    expect(result.hits).toBe(0);
  });

  it("keeps finished batches when a later one fails, so a re-run resumes", async () => {
    const failing = fakeEmbedder({ failOnCall: 2 });
    await expect(embedWithCache(failing.embedder, texts(250), "document", { dir })).rejects.toThrow("provider down");

    const { embedder, calls } = fakeEmbedder();
    const result = await embedWithCache(embedder, texts(250), "document", { dir });
    expect(result).toMatchObject({ hits: 100, embedded: 150 });
    expect(calls.map((c) => c.length)).toEqual([100, 50]);
  });

  it("keeps each request within the token budget", async () => {
    const { embedder, calls } = fakeEmbedder();
    const many = texts(10);
    const budget = countTokens(many[0]) * 3;
    await embedWithCache(embedder, many, "document", { dir, tokenBudget: budget });
    expect(calls.flat()).toEqual(many);
    for (const call of calls) expect(call.reduce((sum, t) => sum + countTokens(t), 0)).toBeLessThanOrEqual(budget);
    expect(calls.length).toBeGreaterThan(1);
  });

  it("leaves no temp files behind", async () => {
    const { embedder } = fakeEmbedder();
    await embedWithCache(embedder, texts(5), "document", { dir });
    const files = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith(".tmp"));
    expect(files).toEqual([]);
  });
});

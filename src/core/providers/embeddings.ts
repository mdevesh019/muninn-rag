import { createGoogle, type GoogleEmbeddingModelOptions } from "@ai-sdk/google";
import { APICallError, embedMany } from "ai";

import { getEnv } from "@/core/env";

// Embeddings provider (PLAN.md §0): EMBEDDING_MODEL (gemini-embedding-001) at
// EMBEDDING_DIM (768, MRL-truncated) via the AI SDK Google provider.
// Callers only say "document" or "query"; the provider's task type is mapped
// here, so switching providers changes this file and the env, nothing else.
// Batches run one at a time. Retries are ours, not the SDK's: its built-in retry
// gives up after 2 attempts and ignores waits over 60 s, too little for a
// free-tier per-minute quota during a full ingest.

export type EmbedKind = "document" | "query";

/** Gemini's batchEmbedContents cap. */
export const MAX_BATCH = 100;

const GEMINI_TASK_TYPES = {
  document: "RETRIEVAL_DOCUMENT",
  query: "RETRIEVAL_QUERY",
} as const satisfies Record<EmbedKind, GoogleEmbeddingModelOptions["taskType"]>;

/** Embeds one batch of ≤ MAX_BATCH texts; returns one vector per text, in order. */
export type EmbedBatch = (texts: string[], kind: EmbedKind) => Promise<number[][]>;

export interface Embedder {
  readonly model: string;
  readonly dim: number;
  /** The provider's task type for `kind` (part of the cache key). */
  taskType(kind: EmbedKind): string;
  /** One vector per text, in order. Throws if a vector isn't `dim` long. */
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

export interface RetryOptions {
  /** Retries after the first attempt. */
  maxRetries?: number;
  /** First backoff delay when the provider gives none; doubles per retry. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (info: { attempt: number; delayMs: number; error: Error }) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The wait a rate-limited response asks for, in ms: the `retry-after` header
 * (seconds or an HTTP date), else Gemini's `"retryDelay": "34s"` in the error body.
 */
export function providerDelayMs(error: APICallError): number | undefined {
  const header = error.responseHeaders?.["retry-after"];
  if (header) {
    const seconds = Number(header);
    const ms = Number.isNaN(seconds) ? Date.parse(header) - Date.now() : seconds * 1000;
    if (!Number.isNaN(ms)) return Math.max(0, ms);
  }
  const match = error.responseBody?.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  return match ? Number(match[1]) * 1000 : undefined;
}

/**
 * Calls `fn`, retrying errors the SDK marks retryable (429, 5xx, network) with
 * exponential backoff, or the provider's requested delay when it gives one.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const {
    maxRetries = 8,
    baseDelayMs = 2_000,
    maxDelayMs = 120_000,
    sleep: wait = sleep,
    onRetry = ({ attempt, delayMs, error }) =>
      console.warn(`embeddings: ${error.message} (retry ${attempt}/${maxRetries} in ${Math.round(delayMs / 1000)} s)`),
  } = options;

  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (!APICallError.isInstance(error) || !error.isRetryable || attempt > maxRetries) throw error;
      const backoff = baseDelayMs * 2 ** (attempt - 1);
      const delayMs = Math.min(providerDelayMs(error) ?? backoff, maxDelayMs);
      onRetry({ attempt, delayMs, error });
      await wait(delayMs);
    }
  }
}

export function createEmbedder(options: {
  model: string;
  dim: number;
  batch: EmbedBatch;
  taskTypes?: Record<EmbedKind, string>;
  retry?: RetryOptions;
}): Embedder {
  const { model, dim, batch, taskTypes = GEMINI_TASK_TYPES, retry } = options;

  return {
    model,
    dim,
    taskType: (kind) => taskTypes[kind],
    async embed(texts, kind) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += MAX_BATCH) {
        const slice = texts.slice(start, start + MAX_BATCH);
        const result = await withRetry(() => batch(slice, kind), retry);
        if (result.length !== slice.length) {
          throw new Error(`${model} returned ${result.length} embeddings for ${slice.length} texts`);
        }
        for (const vector of result) {
          if (vector.length !== dim) {
            throw new Error(`${model} returned a ${vector.length}-dim embedding, expected EMBEDDING_DIM=${dim}`);
          }
          vectors.push(vector);
        }
      }
      return vectors;
    },
  };
}

/** `fetch` is for tests: it lets them inspect the request without the network. */
export function geminiBatch(model: string, dim: number, apiKey: string, fetch?: typeof globalThis.fetch): EmbedBatch {
  const google = createGoogle({ apiKey, fetch });
  return async (texts, kind) => {
    const { embeddings } = await embedMany({
      model: google.embedding(model),
      values: texts,
      maxRetries: 0, // withRetry handles it
      providerOptions: {
        google: { outputDimensionality: dim, taskType: GEMINI_TASK_TYPES[kind] } satisfies GoogleEmbeddingModelOptions,
      },
    });
    return embeddings;
  };
}

let cached: Embedder | undefined;

/** The env-configured embedder (EMBEDDING_MODEL, EMBEDDING_DIM, GOOGLE_GENERATIVE_AI_API_KEY). */
export function getEmbedder(): Embedder {
  if (!cached) {
    const env = getEnv();
    cached = createEmbedder({
      model: env.EMBEDDING_MODEL,
      dim: env.EMBEDDING_DIM,
      batch: geminiBatch(env.EMBEDDING_MODEL, env.EMBEDDING_DIM, env.GOOGLE_GENERATIVE_AI_API_KEY),
    });
  }
  return cached;
}

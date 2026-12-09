import { embedWithCache } from "@/core/ingest/embed-cache";
import type { Embedder } from "@/core/providers/embeddings";
import { withStep } from "@/core/trace/with-step";

import type { PipelineContext } from "../types";

// embed (PLAN.md §3.2): the question becomes one RETRIEVAL_QUERY vector, from
// the same model and dimension as the index (checked at boot by T15).

export interface QueryEmbedding {
  vector: number[];
  model: string;
  dim: number;
  taskType: string;
  cached: boolean;
}

/** Turns a question into its query vector. Injected so callers choose caching. */
export type QueryEmbedder = (text: string) => Promise<QueryEmbedding>;

/** No cache: the right choice on serverless, where the filesystem is read-only. */
export function directQueryEmbedder(embedder: Embedder): QueryEmbedder {
  return async (text) => {
    const [vector] = await embedder.embed([text], "query");
    return { vector, model: embedder.model, dim: embedder.dim, taskType: embedder.taskType("query"), cached: false };
  };
}

/**
 * Through `.cache/embeddings`, for scripts and evals: asking the same question
 * again costs no Gemini quota.
 */
export function cachedQueryEmbedder(embedder: Embedder): QueryEmbedder {
  return async (text) => {
    const { vectors, hits } = await embedWithCache(embedder, [text], "query");
    return {
      vector: vectors[0],
      model: embedder.model,
      dim: embedder.dim,
      taskType: embedder.taskType("query"),
      cached: hits === 1,
    };
  };
}

export function embedStep(ctx: PipelineContext, embedQuery: QueryEmbedder, question: string): Promise<number[]> {
  return withStep(ctx, "embed", async (step) => {
    const { vector, model, dim, taskType, cached } = await embedQuery(question);
    step.data = { model, dim, taskType, cached };
    return vector;
  });
}

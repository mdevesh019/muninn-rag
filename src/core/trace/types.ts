// Trace contract (PLAN.md §3.3): one record per pipeline step. The same records
// feed three consumers: the Pipeline Inspector (live `data-step` parts, or
// `query_logs.trace` on replay), Langfuse (one OpenTelemetry span per step) and
// evals (the `trace` that `runPipeline` returns). Keep it JSON-serializable.

/** C1's naive pipeline steps (§3.2). Later checkpoints add rewrite, fuse, rerank, gate, verify. */
export type StepName = "embed" | "retrieve" | "context" | "generate";

/**
 * - `ok`: the step ran.
 * - `skipped`: the preset turned it off (C3+).
 * - `fallback`: it failed and a fallback value was used. `note` says why.
 * - `error`: it failed with no usable fallback, and the error was rethrown.
 */
export type StepStatus = "ok" | "skipped" | "fallback" | "error";

export interface StepUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Tokens × list price (`providers/pricing.ts`). Actual cost is $0 on the free tiers. */
  estCostUsd: number;
}

/** One retrieved candidate, as the Inspector lists it. */
export interface RetrievedSummary {
  /** 1-based rank in the order retrieve returned it. */
  rank: number;
  chunkId: string;
  /** Cosine distance (`<=>`): 0 is identical, 2 is opposite. */
  distance: number;
  contextHeader: string;
  tokenCount: number;
}

/**
 * What each step records for the Inspector, e.g. rerank: `{ before, after }`.
 * Kept small and JSON-serializable: ids and summaries, not chunk text, which the
 * Inspector can load by id.
 */
export interface StepDataMap {
  embed: { model: string; dim: number; taskType: string; cached: boolean };
  retrieve: { k: number; results: RetrievedSummary[] };
  context: {
    budgetTokens: number;
    usedTokens: number;
    /** The blocks sent, in label order. */
    blocks: { label: string; chunkId: string; tokens: number }[];
    /** Candidates skipped because they didn't fit the budget. */
    dropped: { chunkId: string; tokens: number }[];
  };
  generate: {
    model: string;
    temperature: number;
    reasoningEffort: string;
    finishReason: string;
    answerChars: number;
    /** Our cl100k estimate of instructions + prompt; far above `usage.inputTokens` means truncation. */
    estInputTokens: number;
    /** Time to the first answer token; includes reasoning time. */
    ttftMs?: number;
    /** Reported by Groq; Ollama folds reasoning into output tokens and reports 0. */
    reasoningTokens?: number;
  };
}

export interface StepTraceOf<N extends StepName> {
  name: N;
  status: StepStatus;
  /** Milliseconds from the start of the trace (`TraceContext.t0`) to the start of this step. */
  startMs: number;
  durationMs: number;
  usage?: StepUsage;
  /** Absent when the step failed before recording anything. */
  data?: StepDataMap[N];
  /** e.g. "reranker timed out after 5s; used RRF order". */
  note?: string;
}

/** A union over step names, so `step.name === "generate"` narrows `step.data`. */
export type StepTrace = { [N in StepName]: StepTraceOf<N> }[StepName];

/** The part of the pipeline context that `withStep` reads and writes. The pipeline's ctx extends it. */
export interface TraceContext {
  /** `performance.now()` when the trace began. */
  readonly t0: number;
  /** Steps in the order they finished. */
  readonly trace: StepTrace[];
  /** Called once per finished step, right after it's appended to `trace`. T20 writes `data-step` parts here. */
  readonly onStep?: (step: StepTrace) => void;
}

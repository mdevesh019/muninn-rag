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

/**
 * What each step records for the Inspector, e.g. rerank: `{ before, after }`.
 * Placeholders until T18 gives each C1 step its concrete shape.
 */
export interface StepDataMap {
  embed: Record<string, unknown>;
  retrieve: Record<string, unknown>;
  context: Record<string, unknown>;
  generate: Record<string, unknown>;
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

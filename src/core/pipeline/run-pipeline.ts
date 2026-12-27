import { getDb } from "@/core/db/client";
import type { DomainConfig } from "@/core/domain";
import type { Queryable } from "@/core/ingest/upsert";
import { getEmbedder } from "@/core/providers/embeddings";
import { getLlm, type Llm } from "@/core/providers/llm";
import { withRunSpan } from "@/core/trace/otel";
import type { StepTrace } from "@/core/trace/types";
import { createTraceContext } from "@/core/trace/with-step";

import { parseCitations, type ParsedCitations } from "./citations";
import type { PipelineConfig } from "./presets";
import { contextStep } from "./steps/context";
import { directQueryEmbedder, embedStep, type QueryEmbedder } from "./steps/embed";
import { generateStep } from "./steps/generate";
import { retrieveStep } from "./steps/retrieve";
import type { ContextSource, PipelineContext } from "./types";

// runPipeline (PLAN.md §3.1–3.2): one code path for every preset. C1 runs the
// naive steps: embed → retrieve → context → generate, each through withStep, then
// maps the answer's [S#] markers back to chunks. Later presets switch steps on
// with PipelineConfig flags; they never fork this function.

export interface PipelineDeps {
  db: Queryable;
  llm: Llm;
  embedQuery: QueryEmbedder;
}

/** The env-configured dependencies, with uncached query embedding. */
export function defaultPipelineDeps(): PipelineDeps {
  return { db: getDb(), llm: getLlm(), embedQuery: directQueryEmbedder(getEmbedder()) };
}

export interface PipelineInput {
  domain: DomainConfig;
  config: PipelineConfig;
  question: string;
  deps?: PipelineDeps;
  /** Each answer delta as it streams. T20 writes text parts here. */
  onText?: (delta: string) => void;
  /** Each finished step. T20 writes `data-step` parts here. */
  onStep?: (step: StepTrace) => void;
}

export interface PipelineResult extends ParsedCitations {
  question: string;
  answer: string;
  /** The chunks sent to the model, in label order. */
  sources: ContextSource[];
  /** One record per step, in the order they finished. */
  trace: StepTrace[];
  totalMs: number;
}

/** Runs the pipeline inside one root span, so all its steps land in one Langfuse trace. */
export function runPipeline(input: PipelineInput): Promise<PipelineResult> {
  return withRunSpan(
    {
      name: "pipeline",
      input: input.question,
      metadata: { domain: input.domain.id, config: input.config },
      output: (result) => result.answer,
    },
    () => runSteps(input),
  );
}

async function runSteps(input: PipelineInput): Promise<PipelineResult> {
  const { domain, config, question, onText, onStep } = input;
  const deps = input.deps ?? defaultPipelineDeps();
  const ctx: PipelineContext = { ...createTraceContext({ onStep }), domain, config };

  const vector = await embedStep(ctx, deps.embedQuery, question);
  const candidates = await retrieveStep(ctx, deps.db, vector);
  const context = await contextStep(ctx, candidates);
  const answer = await generateStep(ctx, deps.llm, { contextText: context.text, question, onText });

  return {
    question,
    answer,
    sources: context.sources,
    ...parseCitations(answer, context.sources),
    trace: ctx.trace,
    totalMs: performance.now() - ctx.t0,
  };
}

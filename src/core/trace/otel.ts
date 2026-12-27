import { SpanStatusCode, trace, type Attributes, type Span } from "@opentelemetry/api";

import type { StepTrace } from "./types";
import type { StepSpanHook } from "./with-step";

// OpenTelemetry spans for the pipeline (PLAN.md §3.3): one root span per run and
// one child span per step. This file uses only the OpenTelemetry API, which does
// nothing until langfuse.ts registers a provider, so the pipeline never has to ask
// whether tracing is on.

/** The instrumentation scope of our spans. The Langfuse export filter lets it through. */
export const TRACER_NAME = "muninn-rag";

// Looked up on every call: a provider may be registered after this module loads.
const tracer = () => trace.getTracer(TRACER_NAME);

/** Langfuse reads each `langfuse.observation.metadata.<key>` attribute as one metadata field. */
function metadata(fields: Record<string, unknown>): Attributes {
  const attributes: Attributes = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    attributes[`langfuse.observation.metadata.${key}`] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return attributes;
}

const LEVEL = { ok: "DEFAULT", skipped: "DEFAULT", fallback: "WARNING", error: "ERROR" } as const;

/**
 * The attributes of a finished step. Model and tokens go in metadata, not in
 * Langfuse's usage fields: the AI SDK's nested generation span already reports
 * them there, and reporting them twice would double every trace's token count.
 */
export function stepAttributes(step: StepTrace): Attributes {
  return {
    "langfuse.observation.type": step.name === "retrieve" ? "retriever" : "span",
    "langfuse.observation.level": LEVEL[step.status],
    ...(step.note && { "langfuse.observation.status_message": step.note }),
    ...metadata({ status: step.status, ...step.data, ...(step.usage && { usage: step.usage }) }),
  };
}

/** Opens one span per step. withStep's default hook. */
export const otelStepSpanHook: StepSpanHook = (name, run) =>
  tracer().startActiveSpan(name, (span) =>
    run({
      end(step) {
        span.setAttributes(stepAttributes(step));
        if (step.status === "error") span.setStatus({ code: SpanStatusCode.ERROR, message: step.note });
        span.end();
      },
    }),
  );

function fail(span: Span, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  span.setAttributes({ "langfuse.observation.level": "ERROR", "langfuse.observation.status_message": message });
  span.setStatus({ code: SpanStatusCode.ERROR, message });
}

/**
 * The root span of one pipeline run. Without it, each step would become a trace of
 * its own. `output` picks what Langfuse shows as the run's result.
 */
export function withRunSpan<T>(
  run: { name: string; input: string; metadata?: Record<string, unknown>; output: (result: T) => string },
  fn: () => Promise<T>,
): Promise<T> {
  const attributes: Attributes = {
    "langfuse.trace.name": run.name,
    "langfuse.observation.input": run.input,
    ...metadata(run.metadata ?? {}),
  };
  return tracer().startActiveSpan(run.name, { attributes }, async (span) => {
    try {
      const result = await fn();
      span.setAttribute("langfuse.observation.output", run.output(result));
      return result;
    } catch (error) {
      fail(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

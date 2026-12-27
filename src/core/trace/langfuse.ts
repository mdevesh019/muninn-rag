import { OpenTelemetry } from "@ai-sdk/otel";
import { isDefaultExportSpan, LangfuseSpanProcessor } from "@langfuse/otel";
import type { SpanProcessor } from "@opentelemetry/sdk-trace-base";
import { registerTelemetry } from "ai";

import type { Env } from "@/core/env";

import { TRACER_NAME } from "./otel";

// Sends spans to Langfuse. Called once at startup, by src/instrumentation.ts and by
// scripts. Tracing is optional: without the LANGFUSE_* keys nothing is registered
// and every span in otel.ts is a no-op.

type TracingEnv = Pick<
  Env,
  "tracingEnabled" | "LANGFUSE_BASE_URL" | "LANGFUSE_PUBLIC_KEY" | "LANGFUSE_SECRET_KEY"
>;

export interface Tracing {
  /** Sends every finished span now. A script must await it before exiting, or they're lost. */
  flush(): Promise<void>;
}

/**
 * Registers OpenTelemetry with the Langfuse exporter, or returns undefined when tracing is off.
 *
 * `registerProvider` sets up the global tracer provider. The caller supplies it because
 * the two entry points need different ones: Next.js uses `@vercel/otel`, which fails to
 * load under tsx, so scripts use OpenTelemetry's own Node provider.
 */
export function startTracing(
  env: TracingEnv,
  registerProvider: (processor: SpanProcessor) => void,
): Tracing | undefined {
  if (!env.tracingEnabled) return undefined;

  const processor = new LangfuseSpanProcessor({
    baseUrl: env.LANGFUSE_BASE_URL,
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    // The default filter keeps only LLM spans; this adds the run and step spans.
    // Next.js's own request spans stay out.
    shouldExportSpan: ({ otelSpan }) =>
      otelSpan.instrumentationScope.name === TRACER_NAME || isDefaultExportSpan(otelSpan),
  });

  registerProvider(processor);
  // Every AI SDK call now emits spans (model, tokens, prompt, answer) under the active step.
  registerTelemetry(new OpenTelemetry());

  return { flush: () => processor.forceFlush() };
}

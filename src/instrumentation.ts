// Runs once when a Next.js server instance starts, before it handles requests.
// A mismatched or missing embedding index fails the cold start loudly
// (PLAN.md §1 C1 Exit); /api/health repeats the check on every call.
// Also starts Langfuse tracing when the LANGFUSE_* keys are set.

export async function register() {
  // NEXT_RUNTIME is inlined by the bundler per runtime, so the edge bundle never
  // pulls in pg. It's Next's own build-time switch, not app config, so it's read
  // here rather than through src/core/env.ts.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [
    { assertIndexCompatible, chunkerWarning },
    { registry },
    { getEnv },
    { startTracing },
    { TRACER_NAME },
    { registerOTel },
  ] = await Promise.all([
    import("@/core/ingest/index-check"),
    import("@/domains/registry"),
    import("@/core/env"),
    import("@/core/trace/langfuse"),
    import("@/core/trace/otel"),
    import("@vercel/otel"),
  ]);

  // No instrumentations: @vercel/otel would otherwise add a span to every fetch.
  startTracing(getEnv(), (processor) =>
    registerOTel({ serviceName: TRACER_NAME, spanProcessors: [processor], instrumentations: [] }),
  );

  for (const domain of Object.values(registry)) {
    try {
      const row = await assertIndexCompatible(domain.id);
      const warning = chunkerWarning(row, domain.chunkerVersion);
      if (warning) console.warn(`[index-check] ${warning}`);
    } catch (error) {
      console.error(`[index-check] ${error instanceof Error ? error.message : error}`);
      throw error;
    }
  }
}

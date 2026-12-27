import { otelStepSpanHook } from "./otel";
import type { StepDataMap, StepName, StepStatus, StepTrace, StepTraceOf, StepUsage, TraceContext } from "./types";

// withStep() is the only instrumentation point (PLAN.md §3.3). Every pipeline step
// runs through it, so timing, fallbacks, the live `data-step` feed and Langfuse
// spans can't drift apart.

/** What a step's `fn` (or its fallback) can record while it runs. */
export interface StepHandle<N extends StepName> {
  data?: StepDataMap[N];
  usage?: StepUsage;
  note?: string;
}

/**
 * Runs when `fn` throws. Its return value stands in for the step's result and the
 * step is recorded as `fallback`. Setting `step.note` replaces the default note,
 * so include the error in it.
 */
export type StepFallback<N extends StepName, T> = (error: unknown, step: StepHandle<N>) => T | Promise<T>;

/** One span per step. `end` is called exactly once, with the final record, before withStep returns or throws. */
export interface StepSpan {
  end(step: StepTrace): void;
}

/**
 * Wraps a whole step, so a span opened here is active while `fn` runs and the
 * AI SDK's own spans nest under it.
 */
export type StepSpanHook = <T>(name: StepName, run: (span: StepSpan) => Promise<T>) => Promise<T>;

// The OpenTelemetry hook is the default, not installed at startup: Next.js bundles
// instrumentation.ts apart from the routes, so a hook set there may never reach
// them. It does nothing until a tracer provider is registered (langfuse.ts).
let spanHook: StepSpanHook = otelStepSpanHook;

/** Replaces the span hook for every later step (tests). With no argument, restores the default. */
export function setStepSpanHook(hook?: StepSpanHook): void {
  spanHook = hook ?? otelStepSpanHook;
}

export function createTraceContext(options: { onStep?: (step: StepTrace) => void } = {}): TraceContext {
  return { t0: performance.now(), trace: [], onStep: options.onStep };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * Times `fn`, records a StepTrace on `ctx.trace`, then calls `ctx.onStep`.
 *
 * If `fn` throws, `fallback` (when given) supplies the result and the status is
 * `fallback`. Otherwise the status is `error` and the error is rethrown after it's
 * recorded. Errors that `fn` doesn't throw are invisible here: `streamText`
 * reports provider errors as `error` parts, so a step that consumes a stream must
 * rethrow them.
 *
 * An error thrown by `ctx.onStep` propagates. It's never treated as a step failure.
 */
export async function withStep<N extends StepName, T>(
  ctx: TraceContext,
  name: N,
  fn: (step: StepHandle<N>) => T | Promise<T>,
  fallback?: StepFallback<N, T>,
): Promise<T> {
  return spanHook(name, async (span) => {
    const handle: StepHandle<N> = {};
    const start = performance.now();
    let status: StepStatus = "ok";
    let outcome: Outcome<T>;

    try {
      outcome = { ok: true, value: await fn(handle) };
    } catch (error) {
      const message = errorMessage(error);
      handle.note = undefined;
      if (!fallback) {
        status = "error";
        handle.note = message;
        outcome = { ok: false, error };
      } else {
        try {
          const value = await fallback(error, handle);
          status = "fallback";
          handle.note ??= `${message}; used fallback`;
          outcome = { ok: true, value };
        } catch (fallbackError) {
          status = "error";
          handle.note = `${message}; fallback failed: ${errorMessage(fallbackError)}`;
          outcome = { ok: false, error: fallbackError };
        }
      }
    }

    const step: StepTraceOf<N> = {
      name,
      status,
      startMs: start - ctx.t0,
      durationMs: performance.now() - start,
      ...(handle.usage && { usage: handle.usage }),
      ...(handle.data && { data: handle.data }),
      ...(handle.note && { note: handle.note }),
    };
    // StepTraceOf<N> is one member of the StepTrace union; TS can't see that for a generic N.
    const record = step as StepTrace;

    span.end(record);
    ctx.trace.push(record);
    ctx.onStep?.(record);

    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  });
}

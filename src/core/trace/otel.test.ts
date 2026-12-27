import { trace } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { startTracing } from "./langfuse";
import { flushSpans, withRunSpan } from "./otel";
import { createTraceContext, withStep } from "./with-step";

const exporter = new InMemorySpanExporter();
const spanNamed = (name: string): ReadableSpan => {
  const span = exporter.getFinishedSpans().find((s) => s.name === name);
  if (!span) throw new Error(`no span named ${name}`);
  return span;
};

const run = <T>(fn: () => Promise<T>) =>
  withRunSpan({ name: "pipeline", input: "Q?", metadata: { domain: "d" }, output: String }, fn);

describe("startTracing", () => {
  it("does nothing without the Langfuse keys, and steps still run", async () => {
    const registerProvider = vi.fn();
    expect(startTracing({ tracingEnabled: false }, registerProvider)).toBeUndefined();
    expect(registerProvider).not.toHaveBeenCalled();
    const ctx = createTraceContext();
    await expect(run(() => withStep(ctx, "context", () => 1))).resolves.toBe(1);
    expect(ctx.trace).toHaveLength(1);
    await expect(flushSpans()).resolves.toBeUndefined();
  });
});

describe("OpenTelemetry spans", () => {
  beforeAll(() => {
    new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }).register();
  });
  afterEach(() => exporter.reset());

  it("puts every step under one root span", async () => {
    const ctx = createTraceContext();
    await run(async () => {
      await withStep(ctx, "embed", () => 1);
      await withStep(ctx, "retrieve", () => 2);
      return "A.";
    });

    const root = spanNamed("pipeline");
    expect(root.parentSpanContext).toBeUndefined();
    expect(root.attributes).toMatchObject({
      "langfuse.trace.name": "pipeline",
      "langfuse.observation.input": "Q?",
      "langfuse.observation.output": "A.",
      "langfuse.observation.metadata.domain": "d",
    });
    for (const name of ["embed", "retrieve"]) {
      expect(spanNamed(name).parentSpanContext?.spanId).toBe(root.spanContext().spanId);
      expect(spanNamed(name).spanContext().traceId).toBe(root.spanContext().traceId);
    }
  });

  it("starts its own trace inside another span, such as Next.js's request span", async () => {
    await trace.getTracer("next.js").startActiveSpan("POST /api/chat", async (request) => {
      await run(async () => "A.");
      request.end();
    });
    expect(spanNamed("pipeline").parentSpanContext).toBeUndefined();
    expect(spanNamed("pipeline").spanContext().traceId).not.toBe(spanNamed("POST /api/chat").spanContext().traceId);
  });

  it("flushes through the global provider, and a failed flush doesn't throw", async () => {
    const flush = vi.spyOn(NodeTracerProvider.prototype, "forceFlush");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await flushSpans();
    expect(flush).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();

    flush.mockRejectedValueOnce(new Error("Langfuse is down"));
    await expect(flushSpans()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it("records step data and usage as metadata only, so tokens aren't counted twice", async () => {
    const usage = { model: "m", inputTokens: 10, outputTokens: 2, estCostUsd: 0 };
    await withStep(createTraceContext(), "generate", (step) => {
      step.usage = usage;
    });
    const { attributes } = spanNamed("generate");
    expect(attributes["langfuse.observation.metadata.usage"]).toBe(JSON.stringify(usage));
    expect(Object.keys(attributes).filter((key) => /usage_details|gen_ai/.test(key))).toEqual([]);
  });

  it("marks a fallback as a warning and an error as an error", async () => {
    const ctx = createTraceContext();
    const boom = () => {
      throw new Error("boom");
    };
    await withStep(ctx, "embed", boom, () => 0);
    await expect(run(() => withStep(ctx, "retrieve", boom))).rejects.toThrow("boom");

    expect(spanNamed("embed").attributes).toMatchObject({
      "langfuse.observation.level": "WARNING",
      "langfuse.observation.status_message": "boom; used fallback",
    });
    for (const name of ["retrieve", "pipeline"]) {
      expect(spanNamed(name).attributes["langfuse.observation.level"]).toBe("ERROR");
      expect(spanNamed(name).status).toMatchObject({ message: "boom" });
    }
  });
});

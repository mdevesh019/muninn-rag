import { afterEach, describe, expect, it, vi } from "vitest";

import type { StepTrace } from "./types";
import { createTraceContext, setStepSpanHook, withStep, type StepSpanHook } from "./with-step";

afterEach(() => setStepSpanHook());

describe("withStep", () => {
  it("ok: returns the value and records an ok step with its data and usage", async () => {
    const ctx = createTraceContext();
    const usage = { model: "gpt-oss:20b", inputTokens: 10, outputTokens: 5, estCostUsd: 0 };
    const data = {
      model: "gpt-oss:20b",
      temperature: 0,
      reasoningEffort: "low",
      finishReason: "stop",
      answerChars: 2,
      estInputTokens: 30,
    };

    const value = await withStep(ctx, "generate", async (step) => {
      step.data = data;
      step.usage = usage;
      return 42;
    });

    expect(value).toBe(42);
    expect(ctx.trace).toHaveLength(1);
    const [step] = ctx.trace;
    expect(step).toMatchObject({ name: "generate", status: "ok", data, usage });
    expect(step.durationMs).toBeGreaterThanOrEqual(0);
    expect(step.startMs).toBeGreaterThanOrEqual(0);
    expect(step.note).toBeUndefined();
  });

  it("throw + fallback: returns the fallback value, status fallback, note contains the error", async () => {
    const ctx = createTraceContext();
    const fallback = vi.fn(() => ["fused order"]);

    const value = await withStep(
      ctx,
      "retrieve",
      () => {
        throw new Error("reranker timed out after 5s");
      },
      fallback,
    );

    expect(value).toEqual(["fused order"]);
    expect(fallback).toHaveBeenCalledWith(expect.objectContaining({ message: "reranker timed out after 5s" }), expect.anything());
    expect(ctx.trace).toHaveLength(1);
    expect(ctx.trace[0].status).toBe("fallback");
    expect(ctx.trace[0].note).toContain("reranker timed out after 5s");
  });

  it("throw without fallback: rethrows the error and records status error", async () => {
    const ctx = createTraceContext();
    const error = new Error("embedding API 429");

    await expect(
      withStep(ctx, "embed", () => {
        throw error;
      }),
    ).rejects.toBe(error);

    expect(ctx.trace).toHaveLength(1);
    expect(ctx.trace[0]).toMatchObject({ name: "embed", status: "error", note: "embedding API 429" });
    expect(ctx.trace[0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it("a fallback that throws: rethrows its error and records status error with both messages", async () => {
    const ctx = createTraceContext();
    const fallbackError = new Error("no cached order");

    await expect(
      withStep(
        ctx,
        "retrieve",
        () => {
          throw new Error("db down");
        },
        () => {
          throw fallbackError;
        },
      ),
    ).rejects.toBe(fallbackError);

    expect(ctx.trace[0].status).toBe("error");
    expect(ctx.trace[0].note).toBe("db down; fallback failed: no cached order");
  });

  it("onStep: called once per step, in order, with the records appended to ctx.trace", async () => {
    const seen: StepTrace[] = [];
    const ctx = createTraceContext({ onStep: (step) => seen.push(step) });

    await withStep(ctx, "embed", () => [0.1, 0.2]);
    await withStep(
      ctx,
      "retrieve",
      () => {
        throw new Error("boom");
      },
      () => [],
    );
    await withStep(ctx, "context", async () => "[S1] …");
    await expect(
      withStep(ctx, "generate", () => {
        throw new Error("model unloaded");
      }),
    ).rejects.toThrow("model unloaded");

    expect(seen.map((step) => [step.name, step.status])).toEqual([
      ["embed", "ok"],
      ["retrieve", "fallback"],
      ["context", "ok"],
      ["generate", "error"],
    ]);
    expect(seen).toEqual(ctx.trace);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i].startMs).toBeGreaterThanOrEqual(seen[i - 1].startMs + seen[i - 1].durationMs);
    }
  });

  it("span hook: wraps fn and receives the final record (no-op by default)", async () => {
    const events: string[] = [];
    const hook: StepSpanHook = async (name, run) => {
      events.push(`open ${name}`);
      return run({ end: (step) => events.push(`end ${step.name} ${step.status}`) });
    };
    setStepSpanHook(hook);
    const ctx = createTraceContext();

    await withStep(ctx, "embed", () => {
      events.push("fn");
      return 1;
    });

    expect(events).toEqual(["open embed", "fn", "end embed ok"]);
  });
});

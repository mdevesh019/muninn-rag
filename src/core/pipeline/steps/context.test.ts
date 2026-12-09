import { describe, expect, it } from "vitest";

import { countTokens } from "@/core/ingest/tokens";

import { pipelineContext, retrieved } from "../__fixtures__/chunks";
import { buildContext, CONTEXT_TOKEN_BUDGET, contextStep, formatBlock } from "./context";

describe("buildContext", () => {
  it("labels blocks S1…Sk in rank order, each with its context header then its content", () => {
    const candidates = [retrieved(1), retrieved(2), retrieved(3)];

    const built = buildContext(candidates);

    expect(built.sources.map((s) => [s.label, s.chunkId])).toEqual([
      ["S1", "chunk-1"],
      ["S2", "chunk-2"],
      ["S3", "chunk-3"],
    ]);
    expect(built.text).toBe(
      [
        "[S1] Test · FY2025 10-K · Item 7 · Topic 1\nContent of chunk 1.",
        "[S2] Test · FY2025 10-K · Item 7 · Topic 2\nContent of chunk 2.",
        "[S3] Test · FY2025 10-K · Item 7 · Topic 3\nContent of chunk 3.",
      ].join("\n\n"),
    );
    expect(built.dropped).toEqual([]);
    expect(built.usedTokens).toBe(built.blockTokens.reduce((a, b) => a + b, 0));
  });

  it("keeps a multi-line header (a split table's header rows) on the lines after the label", () => {
    const table = retrieved(1, { kind: "table", contextHeader: "Test · FY2025 10-K · Item 8 · Leases\n| | 2025 | 2024 |" });
    expect(formatBlock("S1", table)).toBe("[S1] Test · FY2025 10-K · Item 8 · Leases\n| | 2025 | 2024 |\nContent of chunk 1.");
  });

  it("skips a block that would exceed the budget, keeps smaller ones after it, and numbers labels without gaps", () => {
    const big = retrieved(2, { content: "word ".repeat(300) });
    const candidates = [retrieved(1), big, retrieved(3)];
    const small = countTokens(formatBlock("S1", retrieved(1)));
    const budget = small * 2 + 5; // room for two small blocks, not the big one

    const built = buildContext(candidates, budget);

    expect(built.sources.map((s) => [s.label, s.chunkId])).toEqual([
      ["S1", "chunk-1"],
      ["S2", "chunk-3"],
    ]);
    expect(built.dropped.map((d) => d.chunk.chunkId)).toEqual(["chunk-2"]);
    expect(built.dropped[0].tokens).toBeGreaterThan(budget);
    expect(built.usedTokens).toBeLessThanOrEqual(budget);
    expect(built.text).not.toContain("chunk-2");
  });

  it("counts a block's label and header against the budget, not just its content", () => {
    const chunk = retrieved(1);
    const blockTokens = countTokens(formatBlock("S1", chunk));
    expect(blockTokens).toBeGreaterThan(countTokens(chunk.content));

    expect(buildContext([chunk], blockTokens).sources).toHaveLength(1);
    expect(buildContext([chunk], blockTokens - 1).sources).toHaveLength(0);
  });
});

describe("contextStep", () => {
  it("passes the first contextK candidates and records labels, tokens and drops on the trace", async () => {
    const ctx = pipelineContext();
    const candidates = Array.from({ length: 10 }, (_, i) => retrieved(i + 1));

    const built = await contextStep(ctx, candidates);

    expect(built.sources).toHaveLength(ctx.config.contextK);
    const [step] = ctx.trace;
    expect(step).toMatchObject({ name: "context", status: "ok" });
    if (step.name !== "context") throw new Error("expected the context step");
    expect(step.data).toEqual({
      budgetTokens: CONTEXT_TOKEN_BUDGET,
      usedTokens: built.usedTokens,
      blocks: built.sources.map((s, i) => ({ label: s.label, chunkId: s.chunkId, tokens: built.blockTokens[i] })),
      dropped: [],
    });
    expect(step.data?.blocks.map((b) => b.label)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"]);
  });
});

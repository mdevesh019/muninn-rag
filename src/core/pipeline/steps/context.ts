import { countTokens } from "@/core/ingest/tokens";
import { withStep } from "@/core/trace/with-step";

import type { ContextSource, PipelineContext, RetrievedChunk } from "../types";

// context (PLAN.md §3.2): the top `contextK` chunks become blocks labelled
// [S1]…[Sk], each with its context header, within a token budget. The model
// cites labels, never chunk ids: short labels are easy to copy exactly, and the
// server maps them back (citations.ts).

/**
 * PLAN.md §7.1 keeps context to about 8×500 tokens: free-tier generation quotas
 * count every input token. Text chunks are capped at 600 tokens and table chunks
 * at 1,500, so eight blocks can overshoot; the margin above 4,000 lets one table in.
 */
export const CONTEXT_TOKEN_BUDGET = 5_000;

export interface BuiltContext {
  /** The blocks joined by blank lines, ready for the prompt. */
  text: string;
  /** The chunks sent, in label order. */
  sources: ContextSource[];
  /** Approximate (cl100k_base) tokens of each block, parallel to `sources`. */
  blockTokens: number[];
  /** Approximate (cl100k_base) tokens of the blocks. */
  usedTokens: number;
  /** Candidates that didn't fit, with their block size. */
  dropped: { chunk: RetrievedChunk; tokens: number }[];
}

export function formatBlock(label: string, chunk: Pick<RetrievedChunk, "contextHeader" | "content">): string {
  return `[${label}] ${chunk.contextHeader}\n${chunk.content}`;
}

/**
 * Takes candidates in rank order and keeps each block that still fits the
 * budget. A block that doesn't fit is skipped, not truncated (a cut table loses
 * its meaning), and smaller ones after it can still go in. Labels are numbered
 * over the kept blocks only, so they run S1…Sn without gaps.
 */
export function buildContext(candidates: RetrievedChunk[], budgetTokens = CONTEXT_TOKEN_BUDGET): BuiltContext {
  const sources: ContextSource[] = [];
  const blocks: string[] = [];
  const blockTokens: number[] = [];
  const dropped: BuiltContext["dropped"] = [];
  let usedTokens = 0;

  for (const chunk of candidates) {
    const label = `S${sources.length + 1}`;
    const block = formatBlock(label, chunk);
    const tokens = countTokens(block);
    if (usedTokens + tokens > budgetTokens) {
      dropped.push({ chunk, tokens });
      continue;
    }
    sources.push({ ...chunk, label });
    blocks.push(block);
    blockTokens.push(tokens);
    usedTokens += tokens;
  }

  return { text: blocks.join("\n\n"), sources, blockTokens, usedTokens, dropped };
}

export function contextStep(ctx: PipelineContext, candidates: RetrievedChunk[]): Promise<BuiltContext> {
  return withStep(ctx, "context", (step) => {
    const built = buildContext(candidates.slice(0, ctx.config.contextK));
    step.data = {
      budgetTokens: CONTEXT_TOKEN_BUDGET,
      usedTokens: built.usedTokens,
      blocks: built.sources.map((s, i) => ({ label: s.label, chunkId: s.chunkId, tokens: built.blockTokens[i] })),
      dropped: built.dropped.map((d) => ({ chunkId: d.chunk.chunkId, tokens: d.tokens })),
    };
    return built;
  });
}

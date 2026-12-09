import type { DomainConfig } from "@/core/domain";
import { createTraceContext } from "@/core/trace/with-step";

import { PRESETS } from "../presets";
import type { ContextSource, PipelineContext, RetrievedChunk } from "../types";

/** A retrieved chunk with readable defaults; `n` makes the ids and text unique. */
export function retrieved(n: number, overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    chunkId: `chunk-${n}`,
    sectionId: `section-${n}`,
    documentId: "doc-1",
    kind: "text",
    content: `Content of chunk ${n}.`,
    contextHeader: `Test · FY2025 10-K · Item 7 · Topic ${n}`,
    charStart: n * 100,
    charEnd: n * 100 + 20,
    tokenCount: 6,
    metadata: { company: "TEST", fiscalYear: 2025, item: "7" },
    sectionPath: ["Item 7", `Topic ${n}`],
    documentTitle: "Test 10-K FY2025",
    sourceUri: "https://example.com/test-10k",
    distance: n / 10,
    ...overrides,
  };
}

/** `count` sources labelled S1…S<count>. */
export function sources(count: number): ContextSource[] {
  return Array.from({ length: count }, (_, i) => ({ ...retrieved(i + 1), label: `S${i + 1}` }));
}

/** A naive-preset ctx over a minimal domain that only has an answer prompt. */
export function pipelineContext(answerPrompt = "Answer from the sources."): PipelineContext {
  const domain = { id: "test", prompts: { answer: answerPrompt } } as DomainConfig;
  return { ...createTraceContext(), domain, config: PRESETS.naive };
}

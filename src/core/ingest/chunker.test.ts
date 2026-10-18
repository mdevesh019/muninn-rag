import { describe, expect, it } from "vitest";

import { chunkText, type ChunkOptions } from "./chunker";
import { countTokens } from "./tokens";

/** A sentence of about `words` tokens (one token per word). */
const sentence = (n: number, words = 10) => `Sentence ${n} ${"word ".repeat(words - 3)}end.`;

/** `count` paragraphs of `per` sentences each. */
const paragraphs = (count: number, per: number, words = 10) =>
  Array.from({ length: count }, (_, p) =>
    Array.from({ length: per }, (_, s) => sentence(p * per + s, words)).join(" "),
  ).join("\n\n");

const small: ChunkOptions = { targetTokens: 100, overlapTokens: 10 };

describe("chunkText", () => {
  it("returns short text as one trimmed chunk", () => {
    const text = "  One sentence. Two sentences.\n\n";
    expect(chunkText(text)).toEqual([{ start: 2, end: 30, tokenCount: countTokens("One sentence. Two sentences.") }]);
  });

  it("returns exact slices that start and end on non-whitespace, within the range", () => {
    const text = "HEADER\n\n" + paragraphs(8, 5) + "\n\nFOOTER";
    const start = 8;
    const end = text.length - 8;
    for (const s of chunkText(text, start, end, small)) {
      expect(s.start).toBeGreaterThanOrEqual(start);
      expect(s.end).toBeLessThanOrEqual(end);
      const content = text.slice(s.start, s.end);
      expect(content).toBe(content.trim());
      expect(s.tokenCount).toBe(countTokens(content));
      expect(content).not.toContain("HEADER");
      expect(content).not.toContain("FOOTER");
    }
  });

  it("stays near the target and covers the whole range", () => {
    const text = paragraphs(10, 6);
    const spans = chunkText(text, 0, text.length, small);
    expect(spans.length).toBeGreaterThan(5);
    for (const s of spans) expect(s.tokenCount).toBeLessThanOrEqual(small.targetTokens * 1.1);
    expect(spans[0].start).toBe(0);
    expect(spans.at(-1)!.end).toBe(text.length);
    // No gaps: each chunk starts at or before the previous one's end (plus the separator).
    for (let i = 1; i < spans.length; i++) expect(spans[i].start).toBeLessThanOrEqual(spans[i - 1].end + 2);
  });

  it("ends at a paragraph boundary when one keeps at least half the target", () => {
    // 6 sentences of ~10 tokens: a 60-token paragraph, then the next one doesn't fit whole.
    const text = paragraphs(3, 6);
    const [first] = chunkText(text, 0, text.length, small);
    expect(text.slice(first.end, first.end + 2)).toBe("\n\n");
  });

  it("overlaps consecutive chunks by whole sentences, about overlapTokens", () => {
    const text = paragraphs(1, 40);
    const spans = chunkText(text, 0, text.length, small);
    for (let i = 1; i < spans.length; i++) {
      const overlap = text.slice(spans[i].start, spans[i - 1].end);
      expect(spans[i].start).toBeLessThan(spans[i - 1].end);
      expect(overlap).toMatch(/^Sentence \d+ .*end\.$/);
      expect(countTokens(overlap)).toBeLessThanOrEqual(2 * small.overlapTokens);
    }
  });

  it("splits an overlong sentence at word boundaries", () => {
    const text = "word ".repeat(400).trim();
    const spans = chunkText(text, 0, text.length, small);
    expect(spans.length).toBeGreaterThan(3);
    for (const s of spans) {
      expect(s.tokenCount).toBeLessThanOrEqual(small.targetTokens);
      expect(text.slice(s.start, s.end)).toMatch(/^word( word)*$/);
    }
  });

  it("treats line breaks inside a paragraph as break points", () => {
    const text = Array.from({ length: 30 }, (_, i) => `- bullet ${i} ${"item ".repeat(8)}`).join("\n");
    for (const s of chunkText(text, 0, text.length, small)) {
      expect(text.slice(s.start, s.end)).toMatch(/^- bullet \d+/);
      expect(s.end === text.length || text[s.end] === "\n" || text[s.end] === " ").toBe(true);
    }
  });

  it("is deterministic", () => {
    const text = paragraphs(6, 7);
    expect(chunkText(text, 0, text.length, small)).toEqual(chunkText(text, 0, text.length, small));
  });
});

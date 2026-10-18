import { countTokens } from "./tokens";

// Text chunker (PLAN.md §1 C1 Chunk): packs a range of text into chunks of
// about `targetTokens`, with about `overlapTokens` of overlap. Chunks are
// whole sentences (or lines), and end at a paragraph boundary when one is
// close enough. Domains call it once per text range, so a chunk never crosses
// a section or a table.

export interface ChunkOptions {
  /** Pack up to this many tokens per chunk. */
  targetTokens: number;
  /** Repeat about this many tokens from the end of the previous chunk. */
  overlapTokens: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { targetTokens: 500, overlapTokens: 50 };

/** A chunk of `text`: `text.slice(start, end)`, end exclusive. */
export interface Span {
  start: number;
  end: number;
  tokenCount: number;
}

/** A sentence, line or (for overlong sentences) run of words, trimmed of surrounding whitespace. */
interface Unit {
  start: number;
  end: number;
  tokens: number;
  /** The unit opens a paragraph, so a chunk may end just before it. */
  paragraphStart: boolean;
}

/** End of a sentence: punctuation, optional closing quotes/brackets, whitespace, then not a lowercase letter. */
const SENTENCE_BREAK = /[.!?]["'”’)\]]*\s+(?=[^\sa-z])/g;

/** Paragraph boundaries: a blank line. */
const PARAGRAPH_BREAK = /\n[ \t]*\n\s*/g;

/** `[start, end)` boundaries inside `text`, cut after each regex match. Empty pieces dropped. */
function cut(text: string, start: number, end: number, re: RegExp, extra?: RegExp): [number, number][] {
  const piece = text.slice(start, end);
  const cuts = new Set<number>();
  for (const r of [re, extra]) {
    if (!r) continue;
    for (const m of piece.matchAll(r)) cuts.add(m.index + m[0].length);
  }
  const bounds = [0, ...[...cuts].sort((a, b) => a - b), piece.length];
  const out: [number, number][] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const raw = piece.slice(bounds[i], bounds[i + 1]);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed) out.push([start + bounds[i] + lead, start + bounds[i] + lead + trimmed.length]);
  }
  return out;
}

/** Splits an overlong unit at word boundaries into pieces of at most `limit` tokens (approximately). */
function splitWords(text: string, start: number, end: number, limit: number): [number, number][] {
  const out: [number, number][] = [];
  let pieceStart = -1;
  let pieceEnd = -1;
  let tokens = 0;
  for (const m of text.slice(start, end).matchAll(/\S+/g)) {
    const wStart = start + m.index;
    const wEnd = wStart + m[0].length;
    const t = countTokens(" " + m[0]);
    if (pieceStart !== -1 && tokens + t > limit) {
      out.push([pieceStart, pieceEnd]);
      pieceStart = -1;
      tokens = 0;
    }
    if (pieceStart === -1) pieceStart = wStart;
    pieceEnd = wEnd;
    tokens += t;
  }
  if (pieceStart !== -1) out.push([pieceStart, pieceEnd]);
  return out;
}

function units(text: string, start: number, end: number, limit: number): Unit[] {
  const out: Unit[] = [];
  for (const [pStart, pEnd] of cut(text, start, end, PARAGRAPH_BREAK)) {
    let paragraphStart = true;
    for (const [sStart, sEnd] of cut(text, pStart, pEnd, SENTENCE_BREAK, /\n/g)) {
      const tokens = countTokens(text.slice(sStart, sEnd));
      const pieces = tokens > limit ? splitWords(text, sStart, sEnd, limit) : [[sStart, sEnd] as [number, number]];
      for (const [uStart, uEnd] of pieces) {
        const t = pieces.length === 1 ? tokens : countTokens(text.slice(uStart, uEnd));
        out.push({ start: uStart, end: uEnd, tokens: t, paragraphStart });
        paragraphStart = false;
      }
    }
  }
  return out;
}

/**
 * Packs `text.slice(start, end)` into overlapping chunks. Every span is an
 * exact slice of `text` starting and ending on non-whitespace. Deterministic.
 */
export function chunkText(
  text: string,
  start = 0,
  end = text.length,
  { targetTokens, overlapTokens }: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): Span[] {
  const us = units(text, start, end, targetTokens);
  // prefix[k] = tokens in us[0..k).
  const prefix = [0];
  for (const u of us) prefix.push(prefix[prefix.length - 1] + u.tokens);
  const tokensBetween = (i: number, j: number) => prefix[j] - prefix[i];

  const spans: Span[] = [];
  let i = 0;
  while (i < us.length) {
    // Greedily take whole units up to the target (always at least one).
    let j = i + 1;
    while (j < us.length && tokensBetween(i, j + 1) <= targetTokens) j++;

    // Prefer ending at a paragraph boundary, if that keeps at least half the target.
    if (j < us.length && !us[j].paragraphStart) {
      for (let k = j - 1; k > i; k--) {
        if (tokensBetween(i, k) < targetTokens / 2) break;
        if (us[k].paragraphStart) {
          j = k;
          break;
        }
      }
    }

    const content = text.slice(us[i].start, us[j - 1].end);
    spans.push({ start: us[i].start, end: us[j - 1].end, tokenCount: countTokens(content) });
    if (j >= us.length) break;

    // Step back over trailing units for the overlap: aim for overlapTokens, never more than double it.
    let next = j;
    while (
      next - 1 > i &&
      tokensBetween(next, j) < overlapTokens &&
      tokensBetween(next - 1, j) <= 2 * overlapTokens
    ) {
      next--;
    }
    i = next;
  }
  return spans;
}

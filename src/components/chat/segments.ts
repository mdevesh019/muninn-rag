import { parseCitations } from "@/core/pipeline/citations";

// Splits an answer into plain text and citations, so message.tsx can put a chip
// where each [S#] was. The markers come from the server's own parser, so the two
// can't disagree about what counts as a citation.

export type Segment = { type: "text"; text: string } | { type: "citation"; label: string };

/** A marker cut off by the end of the text so far: `[`, `[S`, `[S2`, `[S2, S`. */
const PARTIAL_MARKER = /[[【]\s*(?:S\d*(?:\s*[,;]\s*(?:S\d*)?)*\s*)?$/;

/**
 * One citation segment per label, so `[S2, S5]` gives two. While the answer is
 * streaming, a half-arrived marker at the end is held back instead of flashing
 * up as text.
 */
export function splitSegments(answer: string, { streaming = false } = {}): Segment[] {
  const text = streaming ? answer.replace(PARTIAL_MARKER, "") : answer;
  const segments: Segment[] = [];
  let end = 0;

  for (const marker of parseCitations(text, []).markers) {
    if (marker.start > end) segments.push({ type: "text", text: text.slice(end, marker.start) });
    for (const label of marker.labels) segments.push({ type: "citation", label });
    end = marker.end;
  }
  if (end < text.length) segments.push({ type: "text", text: text.slice(end) });
  return segments;
}

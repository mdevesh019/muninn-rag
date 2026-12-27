// Splits a section around the cited chunk, so the drawer can highlight it. The
// offsets were stored at ingest and point into the raw markdown, so the cut
// happens before anything is rendered.

export interface HighlightParts {
  before: string;
  chunk: string;
  after: string;
}

/** A markdown table's separator row, e.g. `| --- | :---: |`. */
export const SEPARATOR_ROW = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;

/** The three parts are exact slices: joined, they give `text` back. */
export function splitAtChunk(text: string, charStart: number, charEnd: number): HighlightParts {
  return {
    before: text.slice(0, charStart),
    chunk: text.slice(charStart, charEnd),
    after: text.slice(charEnd),
  };
}

/**
 * The header rows of the table that `offset` cuts through, or "" if it doesn't
 * cut one. Big tables are split across chunks, and the rows after the cut
 * need the header repeated to keep their column names.
 */
export function tableHeaderAt(text: string, offset: number): string {
  // A chunk ends before its line break, so the next row starts one further on.
  const row = text[offset] === "\n" ? offset + 1 : offset;
  if (text[row] !== "|" || text[row - 1] !== "\n") return "";

  let first = row;
  while (first > 0) {
    const previous = text.lastIndexOf("\n", first - 2) + 1;
    if (text[previous] !== "|") break;
    first = previous;
  }
  const rows = text.slice(first, row).split("\n");
  return SEPARATOR_ROW.test(rows[1] ?? "") ? `${rows[0]}\n${rows[1]}\n` : "";
}

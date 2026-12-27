import { SEPARATOR_ROW } from "./highlight";

// The exported filings contain markdown that renderers reject: tables with no
// header row, and bold like `**Name. **`. Both would show up as raw `|` and `*`.
// This repairs them for display only; the stored text, which chunk offsets
// point into, is never changed.

/** `*x*`, `**x**` or `***x***` on one line, with any spaces just inside the markers. */
const EMPHASIS = /(?<![\\*])(\*{1,3})(?!\*)([ \t]*)((?:\\.|[^*|\\\n])*?(?:\\.|[^*|\\\s]))([ \t]*)\1(?!\*)/g;

const STRAY_ASTERISKS = /(?<!\\)\*+/g;

/** Moves spaces out of emphasis, and drops markers with no partner (a chunk can start inside bold text). */
function tidyEmphasis(line: string): string {
  let out = "";
  let end = 0;
  for (const match of line.matchAll(EMPHASIS)) {
    const [whole, marker, lead, inner, trail] = match;
    out += line.slice(end, match.index).replace(STRAY_ASTERISKS, "");
    out += `${lead}${marker}${inner}${marker}${trail}`;
    end = match.index + whole.length;
  }
  return out + line.slice(end).replace(STRAY_ASTERISKS, "");
}

/** Some exported rows have no closing pipe; their last cell still counts. */
function columnCount(row: string): number {
  return row.replace(/^\||(?<!\\)\|\s*$/g, "").split(/(?<!\\)\|/).length;
}

/**
 * GFM needs a header row, then a separator of the same width, and drops any
 * cells beyond that width. Tables that don't fit get an empty header.
 */
function tidyTable(rows: string[]): string[] {
  const columns = Math.max(...rows.map(columnCount));
  const [header, separator] = rows;
  if (separator && SEPARATOR_ROW.test(separator) && columnCount(header) === columns && columnCount(separator) === columns) {
    return rows;
  }
  const body = rows.filter((row) => !SEPARATOR_ROW.test(row));
  return [`|${"  |".repeat(columns)}`, `|${" --- |".repeat(columns)}`, ...body];
}

export function tidyMarkdown(markdown: string): string {
  const out: string[] = [];
  let table: string[] = [];
  const endTable = () => {
    if (table.length > 0) out.push(...tidyTable(table));
    table = [];
  };

  for (const line of markdown.replace(/<\/?u>/g, "").split("\n")) {
    const tidied = tidyEmphasis(line);
    if (line.startsWith("|")) {
      table.push(tidied);
    } else {
      endTable();
      out.push(tidied);
    }
  }
  endTable();
  return out.join("\n");
}

import type { ChunkDraft, SectionDraft } from "@/core/domain";
import { chunkText } from "@/core/ingest/chunker";
import { countTokens } from "@/core/ingest/tokens";

import { headingFinder, type SecChunkMetadata } from "../context-header";
import type { SecDoc } from "./load";
import { toSections, type SectionBlock } from "./sections";

// Chunk step (PLAN.md §1 C1 Chunk): sections from toSections(), then runs of
// text blocks packed by the core chunker (~500 tokens, ~10% overlap) and each
// table block as its own chunk carrying its units. Chunk offsets point into
// the section's text, so `content` is always an exact slice.

/**
 * Most tokens in one table chunk. gemini-embedding-001 takes 2,048 input
 * tokens, and counts are approximate (cl100k_base), so this leaves a margin
 * for the context header too. Bigger tables are split into row ranges.
 */
export const TABLE_TOKEN_CAP = 1500;

type TableBlock = Extract<SectionBlock, { type: "table" }>;

/** One piece of a table: `text.slice(start, end)`. Continuation pieces carry the header rows. */
interface TablePiece {
  start: number;
  end: number;
  tokenCount: number;
  tableHeader?: string;
}

/** A markdown table's separator row, e.g. `| --- | :---: |`. */
const SEPARATOR_ROW = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;

/** A table within the cap is one piece; a bigger one is split into contiguous row ranges. */
export function tablePieces(text: string, block: Pick<TableBlock, "start" | "end">, cap = TABLE_TOKEN_CAP): TablePiece[] {
  const tokenCount = countTokens(text.slice(block.start, block.end));
  if (tokenCount <= cap) return [{ start: block.start, end: block.end, tokenCount }];

  // Row offsets into `text`, end exclusive.
  const rows: [number, number][] = [];
  let pos = block.start;
  for (const line of text.slice(block.start, block.end).split("\n")) {
    rows.push([pos, pos + line.length]);
    pos += line.length + 1;
  }

  // Header rows: the first row, plus the separator row when there is one.
  const headerRows = rows.length > 1 && SEPARATOR_ROW.test(text.slice(...rows[1])) ? 2 : 1;
  const tableHeader = text.slice(rows[0][0], rows[headerRows - 1][1]);
  const headerTokens = countTokens(tableHeader);

  const pieces: TablePiece[] = [];
  let i = 0;
  while (i < rows.length) {
    // Continuation pieces are embedded with the header rows, so those count toward the cap.
    const budget = pieces.length === 0 ? cap : cap - headerTokens;
    const tokensTo = (j: number) => countTokens(text.slice(rows[i][0], rows[j][1]));
    let j = i; // last row in this piece; always at least one row
    while (j + 1 < rows.length && tokensTo(j + 1) <= budget) j++;
    pieces.push({
      start: rows[i][0],
      end: rows[j][1],
      tokenCount: tokensTo(j),
      ...(pieces.length > 0 && { tableHeader }),
    });
    i = j + 1;
  }
  return pieces;
}

/** Consecutive text blocks merged into runs; tables stay one per entry. */
function blockRuns(blocks: SectionBlock[]): SectionBlock[] {
  const runs: SectionBlock[] = [];
  for (const b of blocks) {
    const last = runs.at(-1);
    if (b.type === "text" && last?.type === "text") last.end = b.end;
    else runs.push({ ...b });
  }
  return runs;
}

/** Splits a filing into sections and chunks. Deterministic. */
export function chunkDoc(doc: SecDoc): { sections: SectionDraft[]; chunks: ChunkDraft[] } {
  const { company, fiscalYear } = doc.data;
  const sections = toSections(doc);
  const chunks: ChunkDraft[] = [];

  for (const section of sections) {
    const headingAt = headingFinder(section);
    const base: SecChunkMetadata = { company, fiscalYear, ...section.metadata };

    for (const run of blockRuns(section.blocks)) {
      const pieces =
        run.type === "text"
          ? chunkText(section.text, run.start, run.end).map((s) => ({ ...s, kind: "text" as const }))
          : tablePieces(section.text, run).map((p) => ({ ...p, kind: "table" as const }));

      for (const p of pieces) {
        const metadata: SecChunkMetadata = run.type === "table" ? { ...base, units: run.units } : base;
        chunks.push({
          sectionOrdinal: section.ordinal,
          ordinal: chunks.length,
          kind: p.kind,
          content: section.text.slice(p.start, p.end),
          charStart: p.start,
          charEnd: p.end,
          tokenCount: p.tokenCount,
          metadata: { ...metadata },
          heading: headingAt(p.start),
          ...("tableHeader" in p && p.tableHeader !== undefined && { tableHeader: p.tableHeader }),
        });
      }
    }
  }

  return {
    sections: sections.map(({ ordinal, path, title, text, metadata }) => ({ ordinal, path, title, text, metadata })),
    chunks,
  };
}

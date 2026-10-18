import type { ExportedBlock, ExportedItem } from "./export-schema";
import { SECTION_SEPARATOR } from "./risk-factors";

// Page furniture: the filings are paginated, and page breaks survive the export
// as lines that aren't content. Alphabet repeats a one-row table header and a
// page number on every page; META, AMZN and TSLA put a "Table of Contents"
// back-link line at each break. Left in, they become junk chunks, cut text
// runs at every page and add false paragraph breaks, often mid-sentence.
// Only whole blocks and whole paragraphs that match exactly are removed.

/** Alphabet's running page header, exported as its own one-row table. */
const PAGE_HEADER_TABLE = /^\|\s*Table of Contents\s*\|\s*Alphabet Inc\.\s*\|$/;

/** A paragraph that is only a page number (Alphabet, `5\.`) or a back-link line. */
const FURNITURE_PARAGRAPH = /^(?:\d{1,3}\\\.|<u>Table of Contents<\/u>)$/;

export const isPageHeaderTable = (block: ExportedBlock) =>
  block.type === "table" && PAGE_HEADER_TABLE.test(block.markdown.trim());

export const isFurnitureParagraph = (paragraph: string) => FURNITURE_PARAGRAPH.test(paragraph.trim());

/**
 * The item without page furniture: page-header tables dropped, furniture
 * paragraphs cut out of text blocks, and blocks left empty dropped. Everything
 * else is unchanged.
 */
export function stripPageFurniture(item: ExportedItem): ExportedItem {
  const blocks: ExportedBlock[] = [];
  for (const block of item.blocks) {
    if (block.type === "table") {
      if (!isPageHeaderTable(block)) blocks.push(block);
      continue;
    }
    const paragraphs = block.markdown.split(SECTION_SEPARATOR);
    const kept = paragraphs.filter((p) => !isFurnitureParagraph(p));
    if (kept.length === paragraphs.length) blocks.push(block);
    else if (kept.some((p) => p.trim())) blocks.push({ ...block, markdown: kept.join(SECTION_SEPARATOR) });
  }
  return { ...item, blocks };
}

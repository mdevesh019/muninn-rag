import type { ChunkDraft } from "@/core/domain";

import { companyOf, type Item, type Ticker } from "./config";
import { isCategory, unescapeMarkdown } from "./ingest/risk-factors";
import type { SecSection } from "./ingest/sections";

// Context headers (PLAN.md §1 C1): a line embedded in front of each chunk, e.g.
// `Meta · FY2025 10-K · Item 7 · Capital Expenditures`. FY2024 and FY2025 text
// is nearly identical, and a cut chunk loses the heading it sat under, so the
// header puts the company, year, item and topic back.

/** `ChunkDraft.metadata` for this domain. */
export interface SecChunkMetadata {
  company: Ticker;
  fiscalYear: number;
  /** Absent in a full_document fallback. */
  item?: Item;
  /** Table chunks only; null when the export found no units. */
  units?: string | null;
}

/**
 * A one-line paragraph that is all bold spans (`**Overview**`,
 * `**Note 14\.** **Income Taxes**`) or one italic span (`*Net Sales*`).
 * Broader than the Item 1A splitter's rule, which only needs risk headings.
 */
const HEADING_PARAGRAPH = /^(?:\*\*[^*\n]+\*\*[ \t]*)+$|^\*[^*\n]+\*$/;

interface Heading {
  start: number;
  label: string;
}

/**
 * Topic headings in a section's text, in order. Skips sentence-like lines
 * (ending in `.` or `:`, e.g. italic notes and bold lead-in bullets), units
 * captions ("(In millions)"), the item's own title line ("ITEM 7. MANAGEMENT'S
 * DISCUSSION …"), and in Item 1A the category lines: a risk factor's title
 * already names its topic.
 */
function topicHeadings(section: SecSection): Heading[] {
  const headings: Heading[] = [];
  const { text } = section;
  let start = 0;
  while (start < text.length) {
    const next = text.indexOf("\n\n", start);
    const end = next === -1 ? text.length : next;
    const paragraph = text.slice(start, end);
    if (HEADING_PARAGRAPH.test(paragraph)) {
      const label = unescapeMarkdown(paragraph.replace(/\*/g, ""));
      const skip =
        /[.:]$/.test(label) ||
        label.startsWith("(") ||
        /^Item\s+\d/i.test(label) ||
        (section.metadata.item === "1A" && isCategory(label));
      if (label && !skip) headings.push({ start, label });
    }
    if (next === -1) break;
    start = next + 2;
  }
  return headings;
}

/**
 * Returns a function giving the nearest heading at an offset into
 * `section.text`: the last topic heading starting at or before it, or the
 * section title if there's none.
 */
export function headingFinder(section: SecSection): (offset: number) => string {
  const headings = topicHeadings(section);
  return (offset) => {
    let heading = section.title;
    for (const h of headings) {
      if (h.start > offset) break;
      heading = h.label;
    }
    return heading;
  };
}

/** `<Company> · FY<year> 10-K · Item <n> · <heading>`, then a split table's header rows on their own lines. */
export function contextHeader(chunk: ChunkDraft): string {
  const { company, fiscalYear, item } = chunk.metadata as unknown as SecChunkMetadata;
  const parts = [companyOf(company).shortName, `FY${fiscalYear} 10-K`];
  if (item) parts.push(`Item ${item}`);
  parts.push(chunk.heading);
  const line = parts.join(" · ");
  return chunk.tableHeader ? `${line}\n${chunk.tableHeader}` : line;
}

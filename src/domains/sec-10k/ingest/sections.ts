import type { SectionDraft } from "@/core/domain";

import type { Item } from "../config";
import type { ExportedItem } from "./export-schema";
import type { SecDoc } from "./load";
import { stripPageFurniture } from "./page-furniture";
import { SECTION_SEPARATOR, splitRiskFactors } from "./risk-factors";

// Sections (PLAN.md §4 `sections`): what the source viewer renders and what
// chunks point into. Items 1, 7 and 8 are one section each; Item 1A is split
// per risk factor; a full_document fallback is one section with no item.
// Page furniture is stripped from each item first (page-furniture.ts).

/** One export block, located by offsets into `SecSection.text` (end exclusive). */
export type SectionBlock =
  | { type: "text"; start: number; end: number }
  | { type: "table"; start: number; end: number; units: string | null };

/** A core `SectionDraft` plus the blocks the chunker needs. */
export interface SecSection extends SectionDraft {
  /** e.g. ["Item 7"], ["Item 1A", "Operating Risks", "We Face Intense Competition"]. */
  path: string[];
  /** The item's form title ("Risk Factors") or the risk heading. */
  title: string;
  /** `{item}`, or `{}` for a full_document fallback. */
  metadata: { item?: Item };
  /** The export blocks inside this section, clipped where Item 1A was split. */
  blocks: SectionBlock[];
}

/** The item's text, as every section's `text` is built: blocks joined with "\n\n". Sections use the stripped item. */
export function itemText(item: ExportedItem): string {
  return item.blocks.map((b) => b.markdown).join(SECTION_SEPARATOR);
}

/** The item's blocks with offsets into `itemText(item)`. */
function itemBlocks(item: ExportedItem): SectionBlock[] {
  let offset = 0;
  return item.blocks.map((b) => {
    const start = offset;
    const end = start + b.markdown.length;
    offset = end + SECTION_SEPARATOR.length;
    return b.type === "table" ? { type: "table", start, end, units: b.units } : { type: "text", start, end };
  });
}

/** Blocks overlapping `[start, end)` of the item text, clipped and rebased onto the slice. */
function clipBlocks(blocks: SectionBlock[], start: number, end: number): SectionBlock[] {
  return blocks
    .filter((b) => b.end > start && b.start < end)
    .map((b) => ({ ...b, start: Math.max(b.start, start) - start, end: Math.min(b.end, end) - start }));
}

type Draft = Omit<SecSection, "ordinal">;

function itemSections(item: ExportedItem): Draft[] {
  const text = itemText(item);
  const blocks = itemBlocks(item);

  if (item.item === null) {
    return [{ path: ["Full document"], title: item.title, text, metadata: {}, blocks }];
  }

  const label = `Item ${item.item}`;
  if (item.item !== "1A") {
    return [{ path: [label], title: item.title, text, metadata: { item: item.item }, blocks }];
  }

  return splitRiskFactors(text).map((s) => ({
    path: s.heading ? [label, ...(s.category ? [s.category] : []), s.heading] : [label],
    title: s.heading ?? item.title,
    text: text.slice(s.start, s.end),
    metadata: { item: "1A" },
    blocks: clipBlocks(blocks, s.start, s.end),
  }));
}

/** Turns a loaded filing into ordered sections, items in export order, without page furniture. */
export function toSections(doc: SecDoc): SecSection[] {
  return doc.data.items
    .map(stripPageFurniture)
    .flatMap(itemSections)
    .map((s, ordinal) => ({ ordinal, ...s }));
}

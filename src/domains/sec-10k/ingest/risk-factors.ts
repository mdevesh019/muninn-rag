// Item 1A split (PLAN.md §1 C1 Chunk): one section per risk factor.
//
// T3/T4 found the same subheading style in all 8 filings: the whole line is
// wrapped in `**…**`, sometimes with a space before the closing marker. So
// there is no per-company override. Three kinds of heading line appear:
//   - risk headings: one per risk factor; each starts a section.
//   - category lines ("Risks Related to …", AMZN's "Operating Risks"): the
//     middle path level. A category line directly above a risk heading opens
//     that risk factor's section, so its text isn't glued onto the previous one.
//   - other: TSLA's `**ITEM 1A\. RISK FACTORS **` and META's "Summary Risk
//     Factors". They stay in the intro, along with META's summary bullets and
//     the summary's repeated category lines.

/** A line that is entirely `**…**`, with no `**` inside. */
const HEADING_LINE = /^\*\*(\S(?:.*?\S)?)\s*\*\*$/;

/** "Risks Related to …", "Risks Specific to …", or up to 4 words ending in "Risks". */
const CATEGORY = /^(?:Risks (?:Related|Specific) to\b.*|(?:\S+ ){0,3}Risks)$/i;

/** Is this (unescaped) heading label an Item 1A category line? */
export const isCategory = (label: string) => CATEGORY.test(label);

const OTHER = [/^Item 1A\b/i, /^Summary Risk Factors$/i];

/** The separator between paragraphs, and between sections when they're rejoined. */
export const SECTION_SEPARATOR = "\n\n";

/** One slice of the Item 1A text: `text.slice(start, end)`. */
export interface RiskFactorSlice {
  start: number;
  end: number;
  /** Absent for the intro. */
  category?: string;
  /** The risk heading, unescaped. Absent for the intro. */
  heading?: string;
}

type HeadingLine = { kind: "risk" | "category" | "other"; start: number; end: number; label: string };

/** Removes markdown backslash escapes (`\.` → `.`) and collapses whitespace, for paths and titles. */
export function unescapeMarkdown(s: string): string {
  return s.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
}

/** Heading lines that start a paragraph (at the start of the text or after a blank line). */
function headingLines(text: string): HeadingLine[] {
  const lines: HeadingLine[] = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf("\n", start);
    const end = nl === -1 ? text.length : nl;
    const match = HEADING_LINE.exec(text.slice(start, end));
    const startsParagraph = start === 0 || text.startsWith(SECTION_SEPARATOR, start - 2);
    if (match && !match[1].includes("**") && startsParagraph) {
      const label = unescapeMarkdown(match[1]);
      const kind = OTHER.some((re) => re.test(label)) ? "other" : isCategory(label) ? "category" : "risk";
      lines.push({ kind, start, end, label });
    }
    if (nl === -1) break;
    start = nl + 1;
  }
  return lines;
}

/**
 * Splits Item 1A into an intro plus one slice per risk factor. Slices are in
 * order, and `slices.map(s => text.slice(s.start, s.end)).join("\n\n") === text`.
 * With no risk headings, the result is one intro slice covering the whole text.
 */
export function splitRiskFactors(text: string): RiskFactorSlice[] {
  const lines = headingLines(text);
  const starts: Omit<RiskFactorSlice, "end">[] = [];
  let category: string | undefined;

  lines.forEach((line, i) => {
    if (line.kind === "category") category = line.label;
    if (line.kind !== "risk") return;

    // Open the section at a category line that sits directly above the heading.
    const prev = lines[i - 1];
    const attach = prev?.kind === "category" && text.slice(prev.end, line.start).trim() === "";
    starts.push({ start: attach ? prev.start : line.start, category, heading: line.label });
  });

  const slices: RiskFactorSlice[] = [];
  const introEnd = starts.length > 0 ? starts[0].start - SECTION_SEPARATOR.length : text.length;
  if (introEnd > 0) slices.push({ start: 0, end: introEnd });

  starts.forEach((s, i) => {
    const next = starts[i + 1];
    slices.push({ ...s, end: next ? next.start - SECTION_SEPARATOR.length : text.length });
  });
  return slices;
}

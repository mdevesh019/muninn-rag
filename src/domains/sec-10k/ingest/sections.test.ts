import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import type { Ticker } from "../config";
import { discover, load, type SecDoc } from "./load";
import { stripPageFurniture } from "./page-furniture";
import { splitRiskFactors, unescapeMarkdown } from "./risk-factors";
import { itemText, toSections, type SecSection } from "./sections";

/** Risk headings per filing, the same in both years (plans/c1.md T4 Handoff notes). */
const RISK_HEADINGS: Record<Ticker, number> = { GOOGL: 28, META: 48, AMZN: 24, TSLA: 40 };

const docs: { id: string; doc: SecDoc; sections: SecSection[] }[] = [];

beforeAll(async () => {
  for (const ref of await discover()) {
    const doc = await load(ref);
    docs.push({ id: ref.id, doc, sections: toSections(doc) });
  }
});

const ofItem = (sections: SecSection[], item: string) => sections.filter((s) => s.metadata.item === item);

describe("toSections on the 8 exported filings", () => {
  it("loads all 8", () => {
    expect(docs).toHaveLength(8);
  });

  it("snapshots each filing's section paths", () => {
    for (const { id, sections } of docs) {
      expect(sections.map((s) => s.path.join(" › ")), id).toMatchSnapshot(id);
    }
  });

  it("joining the Item 1A sections reproduces Item 1A (without page furniture) exactly", () => {
    for (const { id, doc, sections } of docs) {
      const original = itemText(stripPageFurniture(doc.data.items.find((i) => i.item === "1A")!));
      const rejoined = ofItem(sections, "1A")
        .map((s) => s.text)
        .join("\n\n");
      expect(rejoined === original, id).toBe(true);
    }
  });

  it("splits Item 1A into the intro plus one section per risk heading", () => {
    for (const { id, doc, sections } of docs) {
      const risk = ofItem(sections, "1A");
      expect(risk, id).toHaveLength(RISK_HEADINGS[doc.data.company] + 1);
      expect(risk[0].path, id).toEqual(["Item 1A"]);
      for (const s of risk.slice(1)) {
        expect(s.path, id).toHaveLength(3);
        expect(s.title, id).toBe(s.path[2]);
      }
    }
  });

  it("keeps Items 1, 7 and 8 whole", () => {
    for (const { id, doc, sections } of docs) {
      for (const item of ["1", "7", "8"]) {
        const exported = doc.data.items.find((i) => i.item === item)!;
        const [section, ...rest] = ofItem(sections, item);
        expect(rest, id).toHaveLength(0);
        expect(section.path).toEqual([`Item ${item}`]);
        expect(section.title).toBe(exported.title);
        expect(section.text === itemText(stripPageFurniture(exported)), `${id} Item ${item}`).toBe(true);
      }
    }
  });

  it("numbers sections 0..n-1 in item order", () => {
    for (const { id, sections } of docs) {
      expect(
        sections.map((s) => s.ordinal),
        id,
      ).toEqual(sections.map((_, i) => i));
      const items = sections.map((s) => s.metadata.item);
      expect([...new Set(items)], id).toEqual(["1", "1A", "7", "8"]);
    }
  });

  it("keeps category lines out of the middle of a risk factor", () => {
    for (const { id, sections } of docs) {
      const risk = ofItem(sections, "1A").slice(1);
      const categories = new Set(risk.map((s) => s.path[1]));
      for (const s of risk) {
        // A category line may open a section (paragraph 0), never sit later in one.
        const later = s.text
          .split("\n\n")
          .slice(1)
          .map((p) => /^\*\*(.+?)\s*\*\*$/.exec(p)?.[1])
          .filter((label) => label !== undefined && categories.has(unescapeMarkdown(label)));
        expect(later, `${id}: ${s.path.join(" › ")}`).toEqual([]);
      }
    }
  });

  it("folds META's Summary Risk Factors and TSLA's item heading into the intro", () => {
    const intro = (id: string) => docs.find((d) => d.id === id)!.sections.find((s) => s.metadata.item === "1A")!;
    expect(intro("meta-fy2025").text).toContain("**Summary Risk Factors**");
    expect(intro("tsla-fy2025").text).toMatch(/^\*\*ITEM 1A\\\. RISK FACTORS \*\*/);
  });

  it("locates every block by offsets into its section's text", () => {
    for (const { id, doc, sections } of docs) {
      const tables = new Set(doc.data.items.flatMap((i) => i.blocks.filter((b) => b.type === "table").map((b) => b.markdown)));
      for (const s of sections) {
        let previousEnd = 0;
        for (const b of s.blocks) {
          expect(b.start, id).toBeGreaterThanOrEqual(previousEnd);
          expect(b.end, id).toBeGreaterThan(b.start);
          expect(b.end, id).toBeLessThanOrEqual(s.text.length);
          if (b.type === "table") expect(tables.has(s.text.slice(b.start, b.end)), id).toBe(true);
          previousEnd = b.end;
        }
      }
    }
  });

  it("keeps whole-item blocks identical to the export, minus page furniture", () => {
    const { doc, sections } = docs.find((d) => d.id === "meta-fy2025")!;
    const item7 = ofItem(sections, "7")[0];
    const exported = stripPageFurniture(doc.data.items.find((i) => i.item === "7")!);
    expect(item7.blocks.map((b) => item7.text.slice(b.start, b.end))).toEqual(exported.blocks.map((b) => b.markdown));
    const table = item7.blocks.find((b) => b.type === "table")!;
    expect(table).toHaveProperty("units");
  });
});

describe("toSections on a full_document fallback", () => {
  it("makes one section with path Full document and no item", async () => {
    const doc = await load({
      id: "full-document",
      uri: path.join(import.meta.dirname, "__fixtures__", "full-document.json"),
    });
    const sections = toSections(doc);
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ ordinal: 0, path: ["Full document"], title: "Full document", metadata: {} });
    expect(sections[0].text).toBe(itemText(doc.data.items[0]));
    expect(sections[0].blocks.map((b) => b.type)).toEqual(["text", "table", "table"]);
  });
});

describe("splitRiskFactors", () => {
  const slices = (text: string) =>
    splitRiskFactors(text).map((s) => ({ ...s, text: text.slice(s.start, s.end) }));

  it("attaches a category line to the risk heading directly below it", () => {
    const text = [
      "**ITEM 1A\\. RISK FACTORS **",
      "*Intro\\.*",
      "**Operating Risks**",
      "**We Face Competition\\.**",
      "Body one.",
      "**We Have Foreign Exchange Risk**",
      "Body two.",
    ].join("\n\n");
    expect(slices(text).map(({ category, heading, text }) => ({ category, heading, text }))).toEqual([
      { category: undefined, heading: undefined, text: "**ITEM 1A\\. RISK FACTORS **\n\n*Intro\\.*" },
      {
        category: "Operating Risks",
        heading: "We Face Competition.",
        text: "**Operating Risks**\n\n**We Face Competition\\.**\n\nBody one.",
      },
      { category: "Operating Risks", heading: "We Have Foreign Exchange Risk", text: "**We Have Foreign Exchange Risk**\n\nBody two." },
    ]);
  });

  it("treats long headings that end in Risks as risk headings", () => {
    const text = "**Legal and Regulatory Risks**\n\n**Our Supplier Relationships Subject Us to a Number of Risks**\n\nBody.";
    expect(splitRiskFactors(text).map((s) => [s.category, s.heading])).toEqual([
      ["Legal and Regulatory Risks", "Our Supplier Relationships Subject Us to a Number of Risks"],
    ]);
  });

  it("ignores bold lines that don't start a paragraph", () => {
    const text = "Intro.\n**Not a heading**\n\nMore.";
    expect(splitRiskFactors(text)).toEqual([{ start: 0, end: text.length }]);
  });

  it("returns the whole text as the intro when there are no headings", () => {
    expect(splitRiskFactors("Just text.")).toEqual([{ start: 0, end: 10 }]);
  });
});

import { beforeAll, describe, expect, it } from "vitest";

import { chunkDoc } from "./chunk";
import type { ExportedItem } from "./export-schema";
import { discover, load, type SecDoc } from "./load";
import { isFurnitureParagraph, isPageHeaderTable, stripPageFurniture } from "./page-furniture";
import { itemText } from "./sections";

/**
 * Page furniture per filing, from T4's export notes (plans/c1.md): Alphabet's
 * header tables and page numbers, and the "Table of Contents" back-link lines.
 * A re-export that changes these shapes fails here instead of leaking junk.
 */
const EXPECTED: Record<string, { tables: number; paragraphs: number }> = {
  "amzn-fy2024": { tables: 0, paragraphs: 61 },
  "amzn-fy2025": { tables: 0, paragraphs: 64 },
  "googl-fy2024": { tables: 79, paragraphs: 78 },
  "googl-fy2025": { tables: 79, paragraphs: 78 },
  "meta-fy2024": { tables: 0, paragraphs: 0 },
  "meta-fy2025": { tables: 0, paragraphs: 109 },
  "tsla-fy2024": { tables: 0, paragraphs: 25 },
  "tsla-fy2025": { tables: 0, paragraphs: 24 },
};

const paragraphsOf = (item: ExportedItem) =>
  item.blocks.flatMap((b) => (b.type === "text" ? b.markdown.split("\n\n") : []));

const docs: { id: string; doc: SecDoc }[] = [];

beforeAll(async () => {
  for (const ref of await discover()) docs.push({ id: ref.id, doc: await load(ref) });
});

describe("stripPageFurniture on the 8 exported filings", () => {
  it("finds the expected furniture in each filing", () => {
    const found = Object.fromEntries(
      docs.map(({ id, doc }) => [
        id,
        {
          tables: doc.data.items.flatMap((i) => i.blocks).filter(isPageHeaderTable).length,
          paragraphs: doc.data.items.flatMap(paragraphsOf).filter(isFurnitureParagraph).length,
        },
      ]),
    );
    expect(found).toEqual(EXPECTED);
  });

  it("removes all of it and keeps every other paragraph, in order", () => {
    for (const { id, doc } of docs) {
      for (const item of doc.data.items) {
        const stripped = stripPageFurniture(item);
        expect(stripped.blocks.filter(isPageHeaderTable), id).toEqual([]);
        expect(paragraphsOf(stripped).filter(isFurnitureParagraph), id).toEqual([]);
        expect(paragraphsOf(stripped), id).toEqual(paragraphsOf(item).filter((p) => !isFurnitureParagraph(p)));
        expect(stripped.blocks.filter((b) => b.type === "table"), id).toEqual(
          item.blocks.filter((b) => b.type === "table" && !isPageHeaderTable(b)),
        );
      }
    }
  });

  it("leaves no furniture in any chunk", () => {
    for (const { id, doc } of docs) {
      for (const c of chunkDoc(doc).chunks) {
        const paragraphs = c.content.split("\n\n");
        expect(paragraphs.filter(isFurnitureParagraph), `${id} chunk ${c.ordinal}`).toEqual([]);
        expect(c.content, `${id} chunk ${c.ordinal}`).not.toMatch(/\|\s*Table of Contents\s*\|\s*Alphabet Inc\./);
      }
    }
  });
});

describe("stripPageFurniture", () => {
  const item = (blocks: ExportedItem["blocks"]): ExportedItem => ({ item: "7", title: "MD&A", blocks });

  it("drops header tables, page numbers, back-link lines and blocks left empty", () => {
    const stripped = stripPageFurniture(
      item([
        { type: "text", markdown: "Revenue grew and we\n\n5\\." },
        { type: "table", markdown: "| Table of Contents | Alphabet Inc. |", units: null },
        { type: "text", markdown: "expect it to grow\\.\n\n<u>Table of Contents</u>\n\n**Costs**" },
        { type: "text", markdown: "12\\." },
        { type: "table", markdown: "| Revenue | 5 |", units: "in millions" },
      ]),
    );
    expect(itemText(stripped)).toBe("Revenue grew and we\n\nexpect it to grow\\.\n\n**Costs**\n\n| Revenue | 5 |");
    expect(stripped.blocks.map((b) => b.type)).toEqual(["text", "text", "table"]);
  });

  it("keeps lookalikes that aren't whole furniture paragraphs or blocks", () => {
    const blocks: ExportedItem["blocks"] = [
      { type: "text", markdown: "Revenue grew 5\\.\n\nSee the Table of Contents\\.\n\n1\\. Overview" },
      { type: "table", markdown: "| Table of Contents | Other Inc. |", units: null },
      { type: "table", markdown: "| 5\\. |", units: null },
    ];
    expect(stripPageFurniture(item(blocks)).blocks).toEqual(blocks);
  });
});

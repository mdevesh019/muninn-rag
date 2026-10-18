import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import type { ChunkDraft, SectionDraft } from "@/core/domain";
import { countTokens } from "@/core/ingest/tokens";

import { contextHeader } from "../context-header";
import { chunkDoc, TABLE_TOKEN_CAP, tablePieces } from "./chunk";
import { discover, load, type SecDoc } from "./load";
import { toSections, type SectionBlock } from "./sections";

type TableBlock = Extract<SectionBlock, { type: "table" }>;

/** Text chunks target ~500 approximate tokens; this is the hard ceiling the plan allows. */
const TEXT_TOKEN_MAX = 600;

const docs: { id: string; doc: SecDoc; sections: SectionDraft[]; chunks: ChunkDraft[] }[] = [];

beforeAll(async () => {
  for (const ref of await discover()) {
    const doc = await load(ref);
    docs.push({ id: ref.id, doc, ...chunkDoc(doc) });
  }
});

const find = (id: string) => docs.find((d) => d.id === id)!;

describe("chunkDoc on the 8 exported filings", () => {
  it("makes chunks for all 8", () => {
    expect(docs).toHaveLength(8);
    for (const { id, chunks } of docs) expect(chunks.length, id).toBeGreaterThan(100);
  });

  it("returns the same sections as toSections, without blocks", () => {
    for (const { id, doc, sections } of docs) {
      const expected = toSections(doc).map(({ ordinal, path, title, text, metadata }) => ({
        ordinal,
        path,
        title,
        text,
        metadata,
      }));
      expect(sections, id).toEqual(expected);
    }
  });

  it("makes every chunk an exact slice of its own section", () => {
    for (const { id, sections, chunks } of docs) {
      for (const c of chunks) {
        const section = sections[c.sectionOrdinal];
        expect(section, id).toBeDefined();
        expect(c.charStart, id).toBeGreaterThanOrEqual(0);
        expect(c.charEnd, id).toBeLessThanOrEqual(section.text.length);
        expect(section.text.slice(c.charStart, c.charEnd) === c.content, `${id} chunk ${c.ordinal}`).toBe(true);
      }
    }
  });

  it("numbers chunks 0..n-1 in section order", () => {
    for (const { id, chunks } of docs) {
      expect(
        chunks.map((c) => c.ordinal),
        id,
      ).toEqual(chunks.map((_, i) => i));
      for (let i = 1; i < chunks.length; i++) {
        expect(chunks[i].sectionOrdinal, id).toBeGreaterThanOrEqual(chunks[i - 1].sectionOrdinal);
      }
    }
  });

  it("keeps text chunks under the ceiling and table chunks under the cap", () => {
    for (const { id, chunks } of docs) {
      for (const c of chunks) {
        const max = c.kind === "text" ? TEXT_TOKEN_MAX : TABLE_TOKEN_CAP;
        expect(c.tokenCount, `${id} chunk ${c.ordinal}`).toBeLessThanOrEqual(max);
      }
    }
  });

  it("puts table blocks, and only table blocks, in table chunks", () => {
    for (const { id, doc, chunks } of docs) {
      const blocks = toSections(doc).map((s) => s.blocks);
      for (const c of chunks) {
        const tables = blocks[c.sectionOrdinal].filter((b) => b.type === "table") as TableBlock[];
        const inside = tables.find((b) => b.start <= c.charStart && c.charEnd <= b.end);
        const overlaps = tables.some((b) => b.start < c.charEnd && c.charStart < b.end);
        if (c.kind === "table") {
          expect(inside, `${id} chunk ${c.ordinal}`).toBeDefined();
          expect(c.metadata.units, id).toBe(inside!.units);
        } else {
          expect(overlaps, `${id} text chunk ${c.ordinal} overlaps a table`).toBe(false);
        }
      }
    }
  });

  it("rebuilds every table block from its table chunks", () => {
    const split: string[] = [];
    for (const { id, doc, chunks } of docs) {
      for (const s of toSections(doc)) {
        for (const b of s.blocks.filter((b) => b.type === "table")) {
          const pieces = chunks.filter(
            (c) => c.kind === "table" && c.sectionOrdinal === s.ordinal && b.start <= c.charStart && c.charEnd <= b.end,
          );
          expect(pieces.map((c) => c.content).join("\n") === s.text.slice(b.start, b.end), id).toBe(true);
          if (pieces.length > 1) split.push(`${id} ${s.path.join(" › ")}: ${pieces.length} pieces`);
        }
      }
    }
    // Oversized tables are rare; this lists them so a change shows up.
    expect(split).toMatchSnapshot();
  });

  it("sets {company, fiscalYear, item} on every chunk, and units on tables only", () => {
    for (const { id, doc, sections, chunks } of docs) {
      for (const c of chunks) {
        const { units, ...filters } = c.metadata;
        expect(filters, id).toEqual({
          company: doc.data.company,
          fiscalYear: doc.data.fiscalYear,
          item: sections[c.sectionOrdinal].metadata.item,
        });
        expect("units" in c.metadata, id).toBe(c.kind === "table");
        if (c.kind === "table") expect(units === null || typeof units === "string", id).toBe(true);
      }
    }
  });

  it("gives every chunk a context header with company, year, item and a heading", () => {
    for (const { id, doc, chunks } of docs) {
      for (const c of chunks) {
        const header = contextHeader(c);
        expect(header, id).toMatch(/^(Alphabet|Meta|Amazon|Tesla) · FY(2024|2025) 10-K · Item (1|1A|7|8) · \S/);
        expect(header, id).toContain(`FY${doc.data.fiscalYear} 10-K`);
        expect(header, id).not.toMatch(/\*|\\/);
        expect(header.includes("\n"), id).toBe(c.tableHeader !== undefined);
      }
    }
  });

  it("snapshots the first context header of each section", () => {
    for (const { id, chunks } of docs) {
      const firsts = chunks.filter((c, i) => i === 0 || c.sectionOrdinal !== chunks[i - 1].sectionOrdinal);
      expect(firsts.map(contextHeader), id).toMatchSnapshot(id);
    }
  });

  it("snapshots the context headers in Meta's FY2025 Item 7", () => {
    const { chunks } = find("meta-fy2025");
    const headers = chunks.filter((c) => c.metadata.item === "7").map(contextHeader);
    expect([...new Set(headers)]).toMatchSnapshot();
  });

  it("names a note by its own heading, not the previous subheading", () => {
    const { chunks } = find("meta-fy2025");
    const tax = chunks.find((c) => c.content.startsWith("**Note 14\\.** **Income Taxes**"))!;
    expect(contextHeader(tax)).toBe("Meta · FY2025 10-K · Item 8 · Note 14. Income Taxes");
  });

  it("heads a risk factor's first chunk with its risk heading, not its category", () => {
    for (const { id, sections, chunks } of docs) {
      for (const s of sections.filter((s) => s.path.length === 3)) {
        const first = chunks.find((c) => c.sectionOrdinal === s.ordinal)!;
        expect(first.heading, `${id}: ${s.path.join(" › ")}`).toBe(s.title);
      }
    }
  });

  it("is deterministic", () => {
    const { doc, sections, chunks } = find("tsla-fy2025");
    expect(chunkDoc(doc)).toEqual({ sections, chunks });
  });
});

describe("chunkDoc on a full_document fallback", () => {
  it("chunks one section with no item, and leaves Item out of the header", async () => {
    const doc = await load({
      id: "full-document",
      uri: path.join(import.meta.dirname, "__fixtures__", "full-document.json"),
    });
    const { sections, chunks } = chunkDoc(doc);
    expect(sections).toHaveLength(1);
    expect(chunks.map((c) => c.kind)).toEqual(["text", "table", "table"]);
    for (const c of chunks) {
      expect(c.metadata).not.toHaveProperty("item");
      expect(contextHeader(c)).toMatch(/^\w+ · FY\d{4} 10-K · [^I]/);
    }
  });
});

describe("tablePieces on an oversized table", () => {
  const header = "|  | 2025 | 2024 |\n| --- | --- | --- |";
  const rows = Array.from({ length: 60 }, (_, i) => `| Line item ${i} | ${i * 1000} | ${i * 900} |`);
  const table = [header, ...rows].join("\n");
  const text = `Intro.\n\n${table}\n\nOutro.`;
  const block = { start: 8, end: 8 + table.length };
  const cap = 200;
  const pieces = tablePieces(text, block, cap);

  it("splits into contiguous row ranges that rebuild the table", () => {
    expect(pieces.length).toBeGreaterThan(2);
    expect(pieces[0].start).toBe(block.start);
    expect(pieces.at(-1)!.end).toBe(block.end);
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].start).toBe(pieces[i - 1].end + 1);
    expect(pieces.map((p) => text.slice(p.start, p.end)).join("\n")).toBe(table);
  });

  it("keeps the header in the first piece and puts it in every continuation's tableHeader", () => {
    expect(text.slice(pieces[0].start, pieces[0].end).startsWith(header)).toBe(true);
    expect(pieces[0].tableHeader).toBeUndefined();
    for (const p of pieces.slice(1)) {
      expect(p.tableHeader).toBe(header);
      expect(text.slice(p.start, p.end)).toMatch(/^\| Line item \d+ \|/);
    }
  });

  it("keeps each piece, plus its header rows, within the cap", () => {
    for (const p of pieces) {
      const embedded = p.tableHeader ? `${p.tableHeader}\n${text.slice(p.start, p.end)}` : text.slice(p.start, p.end);
      expect(p.tokenCount).toBeLessThanOrEqual(cap);
      expect(countTokens(embedded)).toBeLessThanOrEqual(cap + 2);
    }
  });

  it("appends the header rows to a continuation chunk's context header", () => {
    const chunk: ChunkDraft = {
      sectionOrdinal: 0,
      ordinal: 0,
      kind: "table",
      content: text.slice(pieces[1].start, pieces[1].end),
      charStart: pieces[1].start,
      charEnd: pieces[1].end,
      tokenCount: pieces[1].tokenCount,
      metadata: { company: "META", fiscalYear: 2025, item: "8", units: "in millions" },
      heading: "Note 14. Income Taxes",
      tableHeader: pieces[1].tableHeader,
    };
    expect(contextHeader(chunk)).toBe(`Meta · FY2025 10-K · Item 8 · Note 14. Income Taxes\n${header}`);
  });

  it("leaves a table within the cap whole", () => {
    expect(tablePieces(text, block)).toEqual([{ start: block.start, end: block.end, tokenCount: expect.any(Number) }]);
  });
});

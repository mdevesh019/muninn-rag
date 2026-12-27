import { describe, expect, it } from "vitest";

import { splitAtChunk, tableHeaderAt } from "./highlight";

const TABLE = "|  | 2024 | 2025 |\n| --- | --- | --- |\n| Revenue | 164 | 201 |\n| Costs | 95 | 117 |";
const TEXT = `Results were:\n\n${TABLE}\n\nCosts grew.`;

describe("splitAtChunk", () => {
  it("cuts the text into before, chunk and after", () => {
    const start = TEXT.indexOf(TABLE);
    expect(splitAtChunk(TEXT, start, start + TABLE.length)).toEqual({
      before: "Results were:\n\n",
      chunk: TABLE,
      after: "\n\nCosts grew.",
    });
  });

  it("handles a chunk that is the whole section", () => {
    expect(splitAtChunk(TEXT, 0, TEXT.length)).toEqual({ before: "", chunk: TEXT, after: "" });
  });

  it("counts offsets in UTF-16 units, as the chunker does", () => {
    const text = "“Family” 📈 grew. Next.";
    const start = text.indexOf("Next");
    expect(splitAtChunk(text, start, text.length).chunk).toBe("Next.");
  });
});

describe("tableHeaderAt", () => {
  const header = "|  | 2024 | 2025 |\n| --- | --- | --- |\n";

  it("returns the header rows when a chunk starts partway down a table", () => {
    expect(tableHeaderAt(TEXT, TEXT.indexOf("| Costs"))).toBe(header);
  });

  it("returns them when a chunk ends partway down a table", () => {
    expect(tableHeaderAt(TEXT, TEXT.indexOf("\n| Costs"))).toBe(header);
  });

  it("returns nothing at the start or end of a table, or in prose", () => {
    const start = TEXT.indexOf(TABLE);
    for (const offset of [0, start, start + TABLE.length, TEXT.indexOf("grew"), TEXT.length]) {
      expect(tableHeaderAt(TEXT, offset)).toBe("");
    }
  });

  it("returns nothing for a table that has no header rows", () => {
    expect(tableHeaderAt("| a | 1 |\n| b | 2 |\n| c | 3 |", 20)).toBe("");
  });
});

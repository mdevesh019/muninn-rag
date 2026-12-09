import { describe, expect, it } from "vitest";

import { sources } from "./__fixtures__/chunks";
import { parseCitations } from "./citations";

const eight = sources(8);
const labelsOf = (answer: string) => parseCitations(answer, eight).citations.map((c) => c.label);

describe("parseCitations", () => {
  it("maps [S2] to its chunk, section span, path, title and domain metadata", () => {
    const { citations, markers, unknownLabels } = parseCitations("Capex rose [S2].", eight);

    expect(citations).toEqual([
      {
        label: "S2",
        chunkId: "chunk-2",
        sectionId: "section-2",
        documentId: "doc-1",
        charStart: 200,
        charEnd: 220,
        sectionPath: ["Item 7", "Topic 2"],
        documentTitle: "Test 10-K FY2025",
        sourceUri: "https://example.com/test-10k",
        metadata: { company: "TEST", fiscalYear: 2025, item: "7" },
      },
    ]);
    expect(markers).toEqual([{ start: 11, end: 15, labels: ["S2"] }]);
    expect(unknownLabels).toEqual([]);
  });

  it("handles adjacent markers [S2][S5]", () => {
    const { markers } = parseCitations("Both say so [S2][S5].", eight);
    expect(labelsOf("Both say so [S2][S5].")).toEqual(["S2", "S5"]);
    expect(markers.map((m) => m.labels)).toEqual([["S2"], ["S5"]]);
  });

  it("handles a list in one marker: [S2, S5], [S2,S5] and [S2; S5]", () => {
    expect(labelsOf("Both say so [S2, S5].")).toEqual(["S2", "S5"]);
    expect(labelsOf("Both say so [S2,S5].")).toEqual(["S2", "S5"]);
    expect(labelsOf("Both say so [S2; S5].")).toEqual(["S2", "S5"]);
    expect(parseCitations("x [S2, S5].", eight).markers).toEqual([{ start: 2, end: 10, labels: ["S2", "S5"] }]);
  });

  it("ignores [S9] when there are 8 sources, and reports it once", () => {
    const { citations, markers, unknownLabels } = parseCitations("One [S9]. Two [S3][S9]. Three [S9, S1].", eight);

    expect(citations.map((c) => c.label)).toEqual(["S3", "S1"]);
    expect(unknownLabels).toEqual(["S9"]);
    expect(markers).toHaveLength(4);
  });

  it("lists each cited source once, in order of first citation", () => {
    expect(labelsOf("A [S4]. B [S1]. C [S4][S1]. D [S8].")).toEqual(["S4", "S1", "S8"]);
  });

  it("accepts gpt-oss's full-width brackets 【S3】", () => {
    expect(labelsOf("Per the filing 【S3】.")).toEqual(["S3"]);
  });

  it("ignores text that isn't an S-label marker", () => {
    expect(parseCitations("See Note [1], Item [7], [s2], [S] and S2 alone.", eight)).toEqual({
      citations: [],
      markers: [],
      unknownLabels: [],
    });
  });
});

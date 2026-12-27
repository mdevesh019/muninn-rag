import { describe, expect, it } from "vitest";

import { splitSegments, type Segment } from "./segments";

const text = (t: string): Segment => ({ type: "text", text: t });
const cite = (label: string): Segment => ({ type: "citation", label });

describe("splitSegments", () => {
  it("splits text around a marker", () => {
    expect(splitSegments("Capex was $72.22 billion [S8].")).toEqual([
      text("Capex was $72.22 billion "),
      cite("S8"),
      text("."),
    ]);
  });

  it("gives one citation per label for [S1][S2], [S1, S2] and 【S1】【S2】", () => {
    for (const markers of ["[S1][S2]", "[S1, S2]", "【S1】【S2】"]) {
      expect(splitSegments(`Three segments. ${markers}`)).toEqual([text("Three segments. "), cite("S1"), cite("S2")]);
    }
  });

  it("keeps line breaks and other brackets as text", () => {
    const answer = "- North America\n- AWS [a]\n\nSee Note [1]";
    expect(splitSegments(answer)).toEqual([text(answer)]);
  });

  it("returns nothing for an empty answer", () => {
    expect(splitSegments("")).toEqual([]);
  });

  it("holds back a half-arrived marker while streaming", () => {
    for (const partial of ["[", "[S", "[S2", "[S2,", "[S2, ", "[S2, S", "【S2"]) {
      expect(splitSegments(`Revenue rose ${partial}`, { streaming: true })).toEqual([text("Revenue rose ")]);
    }
  });

  it("doesn't hold back finished markers or other brackets while streaming", () => {
    expect(splitSegments("Rose [S2]", { streaming: true })).toEqual([text("Rose "), cite("S2")]);
    expect(splitSegments("See [Note", { streaming: true })).toEqual([text("See [Note")]);
  });

  it("shows an unfinished marker as text once the answer has ended", () => {
    expect(splitSegments("Revenue rose [S2")).toEqual([text("Revenue rose [S2")]);
  });
});

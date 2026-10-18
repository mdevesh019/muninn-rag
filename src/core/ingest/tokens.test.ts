import { describe, expect, it } from "vitest";

import { countTokens } from "./tokens";

describe("countTokens", () => {
  it("counts cl100k_base tokens", () => {
    expect(countTokens("")).toBe(0);
    expect(countTokens("hello world")).toBe(2);
    expect(countTokens("Capital expenditures were $72.2 billion.")).toBeGreaterThan(5);
  });
});

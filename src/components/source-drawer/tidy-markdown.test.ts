import { describe, expect, it } from "vitest";

import { tidyMarkdown } from "./tidy-markdown";

describe("tidyMarkdown", () => {
  it("leaves valid markdown alone", () => {
    const valid = "**Revenue** rose *a lot*\\.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nDone \\*\\.";
    expect(tidyMarkdown(valid)).toBe(valid);
  });

  it("moves spaces out of bold and italics", () => {
    expect(tidyMarkdown("**Shelley L\\. Reynolds\\. ** Ms\\. Reynolds *joined * in")).toBe(
      "**Shelley L\\. Reynolds\\.**  Ms\\. Reynolds *joined*  in",
    );
  });

  it("drops a marker whose partner is outside the passage", () => {
    expect(tidyMarkdown("** WhatsApp is simple\\.")).toBe(" WhatsApp is simple\\.");
  });

  it("removes underline tags", () => {
    expect(tidyMarkdown("<u>Overview</u>")).toBe("Overview");
  });

  it("gives a table without a header an empty one", () => {
    expect(tidyMarkdown("Text\n\n| ARPP | $12 |\n| ARPU | $11 |")).toBe(
      "Text\n\n|  |  |\n| --- | --- |\n| ARPP | $12 |\n| ARPU | $11 |",
    );
  });

  it("moves a misplaced separator to the top", () => {
    expect(tidyMarkdown("| --- | --- |\n| a | 1 |")).toBe("|  |  |\n| --- | --- |\n| a | 1 |");
  });

  it("widens the table when a row has more cells than the header, so none are dropped", () => {
    expect(tidyMarkdown("| a |\n| --- |\n| b | no closing pipe")).toBe("|  |  |\n| --- | --- |\n| a |\n| b | no closing pipe");
  });
});

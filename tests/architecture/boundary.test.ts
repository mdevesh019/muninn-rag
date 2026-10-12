import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const snippet = 'import x from "@/domains/registry";\n\nexport default x;\n';

async function lintAs(filePath: string) {
  const eslint = new ESLint();
  const [result] = await eslint.lintText(snippet, { filePath });
  return result.messages;
}

describe("core/domains boundary (PLAN.md §2)", () => {
  it("rejects a src/domains import from src/core", async () => {
    const messages = await lintAs("src/core/fake.ts");
    const errors = messages.filter((m) => m.severity === 2);
    expect(errors).toHaveLength(1);
    expect(errors[0].ruleId).toBe("no-restricted-imports");
    expect(errors[0].message).toContain("src/core must not import src/domains (PLAN.md §2)");
  });

  it("allows the same import from src/app", async () => {
    const messages = await lintAs("src/app/fake.ts");
    expect(messages.filter((m) => m.severity === 2)).toHaveLength(0);
  });
});

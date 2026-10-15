import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { registry } from "@/domains/registry";

import { COMPANIES, FISCAL_YEARS, ITEMS } from "../config";
import { exportedFilingSchema } from "./export-schema";
import { discover, load } from "./load";

const fixture = (name: string) => ({
  id: name,
  uri: path.join(import.meta.dirname, "__fixtures__", `${name}.json`),
});

const fullDocument = JSON.parse(readFileSync(fixture("full-document").uri, "utf8"));

function issuesOf(json: unknown): string[] {
  const result = exportedFilingSchema.safeParse(json);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

async function errorOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected load to throw");
}

describe("discover", () => {
  it("lists the 8 exported files, sorted", async () => {
    const refs = await discover();
    const expected = COMPANIES.flatMap((c) =>
      FISCAL_YEARS.map((fy) => `${c.ticker.toLowerCase()}-fy${fy}`),
    ).sort();
    expect(refs.map((r) => r.id)).toEqual(expected);
    expect(refs[0].uri).toBe(path.join("data/exported", `${expected[0]}.json`));
  });
});

describe("load", () => {
  it("all exported files validate", async () => {
    const refs = await discover();
    expect(refs).toHaveLength(8);

    for (const ref of refs) {
      const doc = await load(ref);
      const { data } = doc;

      expect(data.fiscalYear).toBe(Number(data.periodOfReport.slice(0, 4)));
      expect(ref.id).toBe(`${data.company.toLowerCase()}-fy${data.fiscalYear}`);
      expect(data.cik).toBe(COMPANIES.find((c) => c.ticker === data.company)!.cik);
      expect(data.extraction).toBe("items");
      expect(data.items.map((i) => i.item)).toEqual([...ITEMS]);

      expect(doc.sourceUri).toBe(data.sourceUrl);
      expect(doc.metadata).toMatchObject({ company: data.company, fiscalYear: data.fiscalYear });
    }
  });

  it("builds the documents row fields", async () => {
    const doc = await load({ id: "meta-fy2025", uri: "data/exported/meta-fy2025.json" });
    expect(doc.title).toBe("Meta Platforms 10-K FY2025");
    expect(doc.sourceUri).toMatch(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1326801\//);
    expect(doc.metadata).toEqual({
      company: "META",
      cik: "0001326801",
      fiscalYear: 2025,
      filedAt: "2026-01-29",
      accession: "0001628280-26-003942",
      extraction: "items",
      edgartoolsVersion: "5.59.1",
    });
  });

  it("rejects a malformed file, naming the field path", async () => {
    const message = await errorOf(load(fixture("malformed")));
    expect(message).toContain("Invalid exported filing");
    expect(message).toContain("items.0.blocks.1.type");
  });

  it("validates a full_document fallback", async () => {
    const doc = await load(fixture("full-document"));
    expect(doc.data.extraction).toBe("full_document");
    expect(doc.data.items).toHaveLength(1);
    expect(doc.data.items[0].item).toBeNull();
    expect(doc.data.issues).not.toHaveLength(0);
    expect(doc.title).toBe("Tesla 10-K FY2025");
  });

  it("rejects a fiscal year that doesn't match the period of report", () => {
    expect(issuesOf({ ...fullDocument, fiscalYear: 2024 })).toEqual([
      "fiscalYear: 2024 doesn't match periodOfReport 2025-12-31",
    ]);
  });

  it("rejects a CIK that isn't the company's", () => {
    expect(issuesOf({ ...fullDocument, cik: "0001326801" })).toEqual([
      "cik: 0001326801 isn't TSLA's CIK (0001318605 in config.ts)",
    ]);
  });

  it("rejects a full_document with an item number and no reason", () => {
    const edited = { ...fullDocument, items: [{ ...fullDocument.items[0], item: "1" }], issues: [] };
    expect(issuesOf(edited)).toEqual([
      "items: full_document must have exactly one item with item: null",
      "issues: full_document must say why in issues",
    ]);
  });

  it("reports a missing file clearly", async () => {
    const message = await errorOf(load({ id: "x", uri: "data/exported/nope.json" }));
    expect(message).toContain("Can't read exported filing data/exported/nope.json");
  });
});

describe("registry", () => {
  it("reaches the sec-10k loader through DomainConfig", async () => {
    const domain = registry["sec-10k"];
    const refs = await domain.ingest.discover();
    expect(refs).toHaveLength(8);
    const doc = await domain.ingest.load(refs[0]);
    expect(doc.title).toBe("Amazon.com 10-K FY2024");
    expect(domain.filters.safeParse({ company: "META", fiscalYear: 2025, item: "1A" }).success).toBe(true);
    expect(domain.filters.safeParse({ company: "MSFT", fiscalYear: 2023, item: "2" }).success).toBe(false);
  });
});

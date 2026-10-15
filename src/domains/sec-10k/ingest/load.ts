import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { ParsedDoc, SourceRef } from "@/core/domain";

import { companyOf } from "../config";
import { exportedFilingSchema, type ExportedFiling } from "./export-schema";

// Load step (PLAN.md §1 C1): read committed JSON, no network, no HTML.

/** Where scripts/export_10k/export.py writes, relative to the repo root. */
export const EXPORT_DIR = "data/exported";

export type SecDoc = ParsedDoc<ExportedFiling>;

/** Every `<ticker>-fy<year>.json` in `dir`, sorted by file name. */
export async function discover(dir = EXPORT_DIR): Promise<SourceRef[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  return files.map((f) => ({ id: path.basename(f, ".json"), uri: path.join(dir, f) }));
}

/** Reads and validates one exported filing; the error names every bad field path. */
export async function load(ref: SourceRef): Promise<SecDoc> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(ref.uri, "utf8"));
  } catch (error) {
    throw new Error(`Can't read exported filing ${ref.uri}: ${(error as Error).message}`);
  }

  const result = exportedFilingSchema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid exported filing ${ref.uri}:\n${problems.join("\n")}`);
  }

  const filing = result.data;
  return {
    sourceUri: filing.sourceUrl,
    title: `${companyOf(filing.company).name} 10-K FY${filing.fiscalYear}`,
    // documents.metadata (PLAN.md §4).
    metadata: {
      company: filing.company,
      cik: filing.cik,
      fiscalYear: filing.fiscalYear,
      filedAt: filing.filedAt,
      accession: filing.accession,
      extraction: filing.extraction,
      edgartoolsVersion: filing.edgartoolsVersion,
    },
    data: filing,
  };
}

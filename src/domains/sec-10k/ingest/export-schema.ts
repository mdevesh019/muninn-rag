import { z } from "zod";

import { companyOf, ITEMS, TICKERS } from "../config";

// The exported filing JSON (PLAN.md §2), the only thing passed from Python
// (scripts/export_10k/export.py) to TypeScript. Validated here so a change on
// the Python side fails loudly at load time instead of deep in ingestion.

const textBlock = z.object({
  type: z.literal("text"),
  markdown: z.string(),
});

const tableBlock = z.object({
  type: z.literal("table"),
  markdown: z.string(),
  /** e.g. "in millions, except per share amounts"; null if the export found none. */
  units: z.string().nullable(),
});

export const blockSchema = z.discriminatedUnion("type", [textBlock, tableBlock]);

export const itemSchema = z.object({
  /** null only in a full_document fallback. */
  item: z.enum(ITEMS).nullable(),
  title: z.string().min(1),
  blocks: z.array(blockSchema).min(1),
});

export const exportedFilingSchema = z
  .object({
    company: z.enum(TICKERS),
    cik: z.string().regex(/^\d{10}$/, "expected a 10-digit zero-padded CIK"),
    fiscalYear: z.int(),
    periodOfReport: z.iso.date(),
    accession: z.string().regex(/^\d{10}-\d{2}-\d{6}$/, "expected an accession like 0001326801-25-000017"),
    filedAt: z.iso.date(),
    sourceUrl: z.url(),
    edgartoolsVersion: z.string().min(1),
    extraction: z.enum(["items", "full_document"]),
    items: z.array(itemSchema).min(1),
    issues: z.array(z.string()),
  })
  .superRefine((filing, ctx) => {
    const expectedCik = companyOf(filing.company).cik;
    if (filing.cik !== expectedCik) {
      ctx.addIssue({
        code: "custom",
        path: ["cik"],
        message: `${filing.cik} isn't ${filing.company}'s CIK (${expectedCik} in config.ts)`,
      });
    }

    // Fiscal year is picked by period of report (PLAN.md §0), so the two must agree.
    if (Number(filing.periodOfReport.slice(0, 4)) !== filing.fiscalYear) {
      ctx.addIssue({
        code: "custom",
        path: ["fiscalYear"],
        message: `${filing.fiscalYear} doesn't match periodOfReport ${filing.periodOfReport}`,
      });
    }

    if (filing.extraction === "full_document") {
      // One item with no item number, and issues say why (PLAN.md §2).
      if (filing.items.length !== 1 || filing.items[0].item !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["items"],
          message: "full_document must have exactly one item with item: null",
        });
      }
      if (filing.issues.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["issues"],
          message: "full_document must say why in issues",
        });
      }
    } else {
      filing.items.forEach((it, i) => {
        if (it.item === null) {
          ctx.addIssue({
            code: "custom",
            path: ["items", i, "item"],
            message: "item is null, but extraction is items",
          });
        }
      });
    }
  });

export type ExportedFiling = z.infer<typeof exportedFilingSchema>;
export type ExportedItem = z.infer<typeof itemSchema>;
export type ExportedBlock = z.infer<typeof blockSchema>;

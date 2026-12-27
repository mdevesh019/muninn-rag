import { z } from "zod";

import smoke from "./smoke.json";

// The corpus (PLAN.md §0): four December fiscal-year companies, FY2024 and FY2025.

// `shortName` is what context headers and citations say ("Meta · FY2025 10-K · …").
export const COMPANIES = [
  { ticker: "GOOGL", name: "Alphabet", shortName: "Alphabet", cik: "0001652044" },
  { ticker: "META", name: "Meta Platforms", shortName: "Meta", cik: "0001326801" },
  { ticker: "AMZN", name: "Amazon.com", shortName: "Amazon", cik: "0001018724" },
  { ticker: "TSLA", name: "Tesla", shortName: "Tesla", cik: "0001318605" },
] as const;

export type Ticker = (typeof COMPANIES)[number]["ticker"];

export const TICKERS = COMPANIES.map((c) => c.ticker) as [Ticker, ...Ticker[]];

export const FISCAL_YEARS = [2024, 2025] as const;

/** The 10-K items the export keeps (PLAN.md §1 C1 Export). */
export const ITEMS = ["1", "1A", "7", "8"] as const;

export type Item = (typeof ITEMS)[number];

export function companyOf(ticker: Ticker) {
  return COMPANIES.find((c) => c.ticker === ticker)!;
}

/** {company, fiscalYear, item}: drives rewrite, the SQL filter and UI chips. */
export const filters = z.object({
  company: z.enum(TICKERS),
  fiscalYear: z.literal(FISCAL_YEARS),
  item: z.enum(ITEMS),
});

/**
 * Written to `index_meta.chunker_version`. Bump it whenever sections or chunks
 * change (splitting rules, sizes, overlap, context headers), so a stale index
 * is easy to spot.
 */
export const CHUNKER_VERSION = "sec-10k-v2";

/** The chat's example questions are the smoke questions, so `pnpm smoke` checks every one. */
export const examples = smoke.map(({ question }) => question);

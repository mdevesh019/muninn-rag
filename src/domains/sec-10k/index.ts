import type { DomainConfig } from "@/core/domain";

import { filters } from "./config";
import type { ExportedFiling } from "./ingest/export-schema";
import { discover, load } from "./ingest/load";

export const secDomain: DomainConfig<ExportedFiling> = {
  id: "sec-10k",
  label: "SEC 10-K filings",
  filters,
  ingest: {
    discover: () => discover(),
    load,
  },
};

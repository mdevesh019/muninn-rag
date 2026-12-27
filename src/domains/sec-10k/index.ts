import type { DomainConfig } from "@/core/domain";

import { CHUNKER_VERSION, examples, filters } from "./config";
import { contextHeader } from "./context-header";
import { chunkDoc } from "./ingest/chunk";
import type { ExportedFiling } from "./ingest/export-schema";
import { discover, load } from "./ingest/load";
import { answerPrompt } from "./prompts";

export const secDomain: DomainConfig<ExportedFiling> = {
  id: "sec-10k",
  label: "SEC 10-K filings",
  filters,
  chunkerVersion: CHUNKER_VERSION,
  ingest: {
    discover: () => discover(),
    load,
    chunk: chunkDoc,
  },
  contextHeader,
  prompts: { answer: answerPrompt },
  examples,
};

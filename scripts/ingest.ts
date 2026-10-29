import { parseArgs } from "node:util";

import { closeDb, getDb } from "@/core/db/client";
import { formatReport, writeDumps } from "@/core/ingest/report";
import { formatSummary, loadAndChunk, runIngest } from "@/core/ingest/run-ingest";
import { getEmbedder } from "@/core/providers/embeddings";
import { getDomain } from "@/domains/registry";

// pnpm ingest --domain <id> [--dry-run] (PLAN.md §1 C1 ingestion).
// Both modes load + chunk every source, print the parse report and write
// data/parsed/*.md. --dry-run stops there: no database, no API calls, no env vars.
// Otherwise every chunk is embedded (via .cache/embeddings), each document is
// replaced in its own transaction, and index_meta records the model and chunker.

const USAGE = "Usage: pnpm ingest --domain <id> [--dry-run]";

async function main() {
  const { values } = parseArgs({
    options: {
      domain: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  if (!values.domain) throw new Error(`--domain is required.\n${USAGE}`);
  const domain = getDomain(values.domain);
  const dryRun = values["dry-run"];

  const docs = await loadAndChunk(domain);

  console.log(`${domain.label} (${domain.id}) · chunker ${domain.chunkerVersion}${dryRun ? " · dry run" : ""}\n`);
  console.log(formatReport(docs));
  console.log("\nTokens are approximate (cl100k_base), counted on chunk content without the context header.");

  const written = await writeDumps(docs, domain);
  console.log(`Wrote ${written.length} dumps: ${written.join(", ")}`);
  if (dryRun) return;

  console.log("");
  try {
    const summary = await runIngest(domain, docs, { db: getDb(), embedder: getEmbedder() });
    console.log(`\n${formatSummary(summary)}`);
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

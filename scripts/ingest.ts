import { parseArgs } from "node:util";

import { formatReport, writeDumps, type ChunkedDoc } from "@/core/ingest/report";
import { getDomain } from "@/domains/registry";

// pnpm ingest --domain <id> [--dry-run] (PLAN.md §1 C1 ingestion).
// --dry-run: load + chunk every source, print the parse report and write
// data/parsed/*.md. No database, no API calls, no env vars needed.
// Without --dry-run (embed + upsert + index_meta) arrives in T14.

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

  if (!values["dry-run"]) {
    throw new Error("Writing to the database isn't implemented yet (T14). Run with --dry-run.");
  }

  const docs: ChunkedDoc[] = [];
  for (const ref of await domain.ingest.discover()) {
    const doc = await domain.ingest.load(ref);
    docs.push({ ref, doc, ...domain.ingest.chunk(doc) });
  }

  console.log(`${domain.label} (${domain.id}) · chunker ${domain.chunkerVersion} · dry run\n`);
  console.log(formatReport(docs));
  console.log("\nTokens are approximate (cl100k_base), counted on chunk content without the context header.");

  const written = await writeDumps(docs, domain);
  console.log(`Wrote ${written.length} dumps: ${written.join(", ")}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

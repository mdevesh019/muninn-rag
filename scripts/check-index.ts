import { parseArgs } from "node:util";

import { closeDb } from "@/core/db/client";
import { assertIndexCompatible, chunkerWarning } from "@/core/ingest/index-check";
import { getDomain, registry } from "@/domains/registry";

// pnpm check:index [--domain <id>]: checks EMBEDDING_MODEL/EMBEDDING_DIM against
// each domain's index_meta row (all registered domains by default). Exits 1 on a
// mismatch, a missing row or a database error. A stale chunker only warns.

async function main() {
  const { values } = parseArgs({ options: { domain: { type: "string" } } });
  const domains = values.domain ? [getDomain(values.domain)] : Object.values(registry);

  try {
    for (const domain of domains) {
      const row = await assertIndexCompatible(domain.id);
      console.log(
        `OK ${row.domain} ${row.embeddingModel}/${row.embeddingDim} ` +
          `(chunker ${row.chunkerVersion}, built ${row.builtAt.toISOString()})`,
      );
      const warning = chunkerWarning(row, domain.chunkerVersion);
      if (warning) console.warn(`Warning: ${warning}`);
    }
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

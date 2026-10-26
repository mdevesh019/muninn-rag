import { parseArgs } from "node:util";

import { embedWithCache } from "@/core/ingest/embed-cache";
import { getEmbedder } from "@/core/providers/embeddings";

// pnpm embed:smoke "<text>": embeds one query through the cache and prints what
// came back. The first run calls the API; repeats are served from .cache/embeddings.

const USAGE = 'Usage: pnpm embed:smoke "<text>"';

async function main() {
  const { positionals } = parseArgs({ allowPositionals: true });
  const text = positionals.join(" ").trim();
  if (!text) throw new Error(USAGE);

  const embedder = getEmbedder();
  const started = performance.now();
  const { vectors, hits } = await embedWithCache(embedder, [text], "query");
  const ms = Math.round(performance.now() - started);
  const [vector] = vectors;

  const norm = Math.hypot(...vector);
  console.log(
    `model=${embedder.model} dim=${vector.length} taskType=${embedder.taskType("query")} cached=${hits === 1} (${ms} ms)`,
  );
  console.log(`first 5: [${vector.slice(0, 5).map((x) => x.toFixed(4)).join(", ")}] · L2 norm ${norm.toFixed(4)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

import { eq } from "drizzle-orm";

import { getDb } from "@/core/db/client";
import { indexMeta } from "@/core/db/schema";
import { getEnv, type Env } from "@/core/env";

import type { Queryable } from "./upsert";

// Vectors from a different model or dimension aren't comparable with the stored
// ones: a mismatch gives silently wrong retrieval, not an error. So the app, the
// health route and `pnpm check:index` refuse to run unless the env matches the
// index_meta row that `pnpm ingest` wrote (PLAN.md §1 C1 Exit, §4).

export type IndexMetaRow = typeof indexMeta.$inferSelect;
type EmbeddingEnv = Pick<Env, "EMBEDDING_MODEL" | "EMBEDDING_DIM">;

export class IndexCompatibilityError extends Error {
  override name = "IndexCompatibilityError";
}

/** Throws IndexCompatibilityError unless `row` exists and matches the env's model and dimension. */
export function checkIndexMeta(
  domainId: string,
  env: EmbeddingEnv,
  row: IndexMetaRow | undefined,
): IndexMetaRow {
  if (!row) {
    throw new IndexCompatibilityError(
      `No index for ${domainId}. Run pnpm ingest --domain ${domainId}.`,
    );
  }
  if (row.embeddingModel !== env.EMBEDDING_MODEL || row.embeddingDim !== env.EMBEDDING_DIM) {
    throw new IndexCompatibilityError(
      `Embedding index mismatch for ${domainId}: ` +
        `env EMBEDDING_MODEL=${env.EMBEDDING_MODEL}, EMBEDDING_DIM=${env.EMBEDDING_DIM}, ` +
        `but index_meta has ${row.embeddingModel}/${row.embeddingDim}. ` +
        `Fix the env vars or re-run pnpm ingest.`,
    );
  }
  return row;
}

/**
 * A warning when the index was built by a different chunker than the domain's
 * current one. Not fatal: the vectors are still comparable, just stale.
 */
export function chunkerWarning(row: IndexMetaRow, chunkerVersion: string): string | undefined {
  if (row.chunkerVersion === chunkerVersion) return undefined;
  return (
    `Index for ${row.domain} was built with chunker ${row.chunkerVersion}, ` +
    `but the domain is now ${chunkerVersion}. Re-run pnpm ingest --domain ${row.domain}.`
  );
}

/** Reads the domain's index_meta row and checks it against the env. Returns the row. */
export async function assertIndexCompatible(
  domainId: string,
  deps: { db?: Queryable; env?: EmbeddingEnv } = {},
): Promise<IndexMetaRow> {
  const env = deps.env ?? getEnv();
  const db = deps.db ?? getDb();
  const [row] = await db.select().from(indexMeta).where(eq(indexMeta.domain, domainId));
  return checkIndexMeta(domainId, env, row);
}

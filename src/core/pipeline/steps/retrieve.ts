import { asc, cosineDistance, eq, sql } from "drizzle-orm";

import { chunks, documents, sections } from "@/core/db/schema";
import type { Queryable } from "@/core/ingest/upsert";
import { withStep } from "@/core/trace/with-step";

import type { PipelineContext, RetrievedChunk } from "../types";

// retrieve (PLAN.md §3.2): vector top-k by cosine distance (`<=>`), filtered by
// domain in SQL and joined to the section and document each chunk came from.
// Domain filters on `metadata` (company, year, item) arrive with rewrite in C3.

/**
 * The `k` chunks of `domain` nearest to `vector`, nearest first.
 *
 * HNSW filters *after* its scan: a plain index scan finds ef_search (40)
 * neighbours across every domain, then drops the other domains' rows, so a
 * filter can return fewer than k (PLAN.md §4). An iterative scan keeps
 * searching until k rows pass; `strict_order` keeps them sorted by distance.
 * `SET LOCAL` needs a transaction, and inside an outer one this is a savepoint.
 */
export async function retrieveChunks(
  db: Queryable,
  { domain, vector, k }: { domain: string; vector: number[]; k: number },
): Promise<RetrievedChunk[]> {
  const distance = cosineDistance(chunks.embedding, vector);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL hnsw.iterative_scan = strict_order`);
    return tx
      .select({
        chunkId: chunks.id,
        sectionId: chunks.sectionId,
        documentId: chunks.documentId,
        kind: chunks.kind,
        content: chunks.content,
        contextHeader: chunks.contextHeader,
        charStart: chunks.charStart,
        charEnd: chunks.charEnd,
        tokenCount: chunks.tokenCount,
        metadata: chunks.metadata,
        sectionPath: sections.path,
        documentTitle: documents.title,
        sourceUri: documents.sourceUri,
        distance: sql<number>`${distance}`.mapWith(Number),
      })
      .from(chunks)
      .innerJoin(sections, eq(sections.id, chunks.sectionId))
      .innerJoin(documents, eq(documents.id, chunks.documentId))
      .where(eq(chunks.domain, domain))
      .orderBy(asc(distance))
      .limit(k);
  });
}

export function retrieveStep(ctx: PipelineContext, db: Queryable, vector: number[]): Promise<RetrievedChunk[]> {
  const k = ctx.config.candidateK;
  return withStep(ctx, "retrieve", async (step) => {
    const results = await retrieveChunks(db, { domain: ctx.domain.id, vector, k });
    step.data = {
      k,
      results: results.map((r, i) => ({
        rank: i + 1,
        chunkId: r.chunkId,
        distance: r.distance,
        contextHeader: r.contextHeader,
        tokenCount: r.tokenCount,
      })),
    };
    return results;
  });
}

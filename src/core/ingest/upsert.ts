import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase } from "drizzle-orm/pg-core";

import * as schema from "@/core/db/schema";
import { chunks, documents, indexMeta, sections } from "@/core/db/schema";
import type { ChunkDraft, ParsedDoc, SectionDraft } from "@/core/domain";

// Idempotent writes (PLAN.md §1 C1 core ingestion, §4). Each document is
// replaced in one transaction: delete by (domain, source_uri), whose cascade
// removes its sections and chunks, then insert it again. A re-run gives the same
// rows (new ids), and a failure leaves the previous version in place.

/** The Drizzle client or an open transaction; inside one, `transaction()` is a savepoint. */
export type Queryable = PgDatabase<NodePgQueryResultHKT, typeof schema>;

/** A chunk ready to store: its context header and the vector of `header + "\n\n" + content`. */
export interface EmbeddedChunk extends ChunkDraft {
  contextHeader: string;
  embedding: number[];
}

/** `documents.content_hash`: sha256 of the domain's validated payload, so it changes only when the source does. */
export function contentHash(doc: ParsedDoc): string {
  return createHash("sha256").update(JSON.stringify(doc.data)).digest("hex");
}

/** Replaces one document with its sections and chunks; returns the new document id. */
export async function upsertDocument(
  db: Queryable,
  domain: string,
  doc: ParsedDoc,
  sectionDrafts: SectionDraft[],
  embedded: EmbeddedChunk[],
): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.delete(documents).where(and(eq(documents.domain, domain), eq(documents.sourceUri, doc.sourceUri)));

    const [{ id: documentId }] = await tx
      .insert(documents)
      .values({
        domain,
        sourceUri: doc.sourceUri,
        title: doc.title,
        metadata: doc.metadata,
        contentHash: contentHash(doc),
      })
      .returning({ id: documents.id });

    const sectionIds = new Map<number, string>();
    if (sectionDrafts.length) {
      const rows = await tx
        .insert(sections)
        .values(
          sectionDrafts.map((s) => ({
            documentId,
            ordinal: s.ordinal,
            path: s.path,
            text: s.text,
            metadata: s.metadata,
          })),
        )
        .returning({ id: sections.id, ordinal: sections.ordinal });
      for (const { id, ordinal } of rows) sectionIds.set(ordinal, id);
    }

    if (embedded.length) {
      await tx.insert(chunks).values(
        embedded.map((c) => {
          const sectionId = sectionIds.get(c.sectionOrdinal);
          if (!sectionId) {
            throw new Error(`${doc.sourceUri}: chunk ${c.ordinal} points at missing section ${c.sectionOrdinal}`);
          }
          return {
            domain,
            documentId,
            sectionId,
            ordinal: c.ordinal,
            kind: c.kind,
            content: c.content,
            contextHeader: c.contextHeader,
            charStart: c.charStart,
            charEnd: c.charEnd,
            tokenCount: c.tokenCount,
            metadata: c.metadata,
            embedding: c.embedding,
          };
        }),
      );
    }

    return documentId;
  });
}

export interface IndexMeta {
  domain: string;
  embeddingModel: string;
  embeddingDim: number;
  chunkerVersion: string;
}

/** Records which embedding model, dimension and chunker built the domain's index (checked at boot, T15). */
export async function upsertIndexMeta(db: Queryable, meta: IndexMeta): Promise<void> {
  const { embeddingModel, embeddingDim, chunkerVersion } = meta;
  await db
    .insert(indexMeta)
    .values(meta)
    .onConflictDoUpdate({
      target: indexMeta.domain,
      set: { embeddingModel, embeddingDim, chunkerVersion, builtAt: sql`now()` },
    });
}

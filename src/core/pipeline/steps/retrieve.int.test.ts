import { TransactionRollbackError } from "drizzle-orm/errors";
import { afterAll, describe, expect, it } from "vitest";

import { closeDb, getDb } from "@/core/db/client";
import type { ChunkDraft, ParsedDoc, SectionDraft } from "@/core/domain";
import { upsertDocument, type EmbeddedChunk, type Queryable } from "@/core/ingest/upsert";

import { retrieveChunks } from "./retrieve";

// Needs `docker compose up -d db` and `pnpm db:migrate`. Runs in a rolled-back
// transaction and only reads its own domains: the local database also holds the
// real sec-10k index.

const DOMAIN = "test-retrieve";
const OTHER_DOMAIN = "test-retrieve-other";
const DIM = 768;

async function rolledBack(fn: (tx: Queryable) => Promise<void>): Promise<void> {
  await getDb()
    .transaction(async (tx) => {
      await fn(tx);
      tx.rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof TransactionRollbackError)) throw error;
    });
}

afterAll(closeDb);

/** [1, slope, 0, …]: its cosine distance to QUERY grows with `slope`. */
function vector(slope: number): number[] {
  const v = Array<number>(DIM).fill(0);
  v[0] = 1;
  v[1] = slope;
  return v;
}

const QUERY = vector(0);

function doc(domain: string): ParsedDoc {
  return { sourceUri: `https://example.com/${domain}`, title: `${domain} 10-K`, metadata: {}, data: {} };
}

const section: SectionDraft = {
  ordinal: 0,
  path: ["Item 7", "Results"],
  title: "Results",
  text: "x".repeat(1_000),
  metadata: { item: "7" },
};

function chunk(ordinal: number, slope: number): EmbeddedChunk {
  const draft: ChunkDraft = {
    sectionOrdinal: 0,
    ordinal,
    kind: "text",
    content: "x".repeat(10),
    charStart: ordinal * 10,
    charEnd: ordinal * 10 + 10,
    tokenCount: 3,
    metadata: { company: "TEST", fiscalYear: 2025, item: "7" },
    heading: "Results",
  };
  return { ...draft, contextHeader: `Test · chunk ${ordinal}`, embedding: vector(slope) };
}

describe("retrieveChunks", () => {
  it("returns the k nearest chunks of the domain, sorted by distance, joined to section and document", async () => {
    await rolledBack(async (tx) => {
      // 10 chunks, inserted out of distance order: chunk n has slope n/5.
      const order = [7, 2, 9, 0, 5, 3, 8, 1, 6, 4];
      const documentId = await upsertDocument(tx, DOMAIN, doc(DOMAIN), [section], order.map((n) => chunk(n, n / 5)));
      // Another domain's chunk is identical to the query: nearest overall, but filtered out.
      await upsertDocument(tx, OTHER_DOMAIN, doc(OTHER_DOMAIN), [section], [chunk(0, 0)]);

      const rows = await retrieveChunks(tx, { domain: DOMAIN, vector: QUERY, k: 8 });

      expect(rows).toHaveLength(8);
      expect(rows.map((r) => r.contextHeader)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((n) => `Test · chunk ${n}`));
      const distances = rows.map((r) => r.distance);
      expect(distances).toEqual([...distances].sort((a, b) => a - b));
      expect(distances[0]).toBeCloseTo(0, 6);
      // cosine distance of [1, 0.2] to [1, 0] = 1 - 1/√1.04
      expect(distances[1]).toBeCloseTo(1 - 1 / Math.sqrt(1.04), 6);

      expect(rows[0]).toMatchObject({
        documentId,
        kind: "text",
        charStart: 0,
        charEnd: 10,
        tokenCount: 3,
        metadata: { company: "TEST", fiscalYear: 2025, item: "7" },
        sectionPath: ["Item 7", "Results"],
        documentTitle: `${DOMAIN} 10-K`,
        sourceUri: `https://example.com/${DOMAIN}`,
      });
      expect(rows.every((r) => r.documentId === documentId)).toBe(true);
    });
  });

  it("returns fewer than k when the domain has fewer chunks, and none for an unknown domain", async () => {
    await rolledBack(async (tx) => {
      await upsertDocument(tx, DOMAIN, doc(DOMAIN), [section], [chunk(0, 0), chunk(1, 1)]);

      expect(await retrieveChunks(tx, { domain: DOMAIN, vector: QUERY, k: 8 })).toHaveLength(2);
      expect(await retrieveChunks(tx, { domain: "no-such-domain", vector: QUERY, k: 8 })).toEqual([]);
    });
  });
});

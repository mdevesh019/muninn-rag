import { asc, eq } from "drizzle-orm";
import { TransactionRollbackError } from "drizzle-orm/errors";
import { afterAll, describe, expect, it } from "vitest";

import { closeDb, getDb } from "@/core/db/client";
import { chunks, documents, indexMeta, sections } from "@/core/db/schema";
import type { ChunkDraft, ParsedDoc, SectionDraft } from "@/core/domain";

import { contentHash, upsertDocument, upsertIndexMeta, type EmbeddedChunk, type Queryable } from "./upsert";

// Needs `docker compose up -d db` and `pnpm db:migrate`. Each test runs inside a
// Drizzle transaction that is rolled back; upsertDocument's own transaction
// becomes a savepoint inside it.

const DOMAIN = "test-upsert";
const DIM = 768;

/** Runs `fn` in a transaction and rolls it back, so the database is left as it was. */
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

const doc: ParsedDoc = {
  sourceUri: "https://example.com/test-10k",
  title: "Test 10-K FY2025",
  metadata: { company: "TEST", fiscalYear: 2025 },
  data: { items: ["a", "b"] },
};

const sectionDrafts: SectionDraft[] = [
  { ordinal: 0, path: ["Item 1"], title: "Business", text: "Alpha. Beta.", metadata: { item: "1" } },
  { ordinal: 1, path: ["Item 7"], title: "MD&A", text: "Gamma.", metadata: { item: "7" } },
];

function chunk(sectionOrdinal: number, ordinal: number, content: string, text: string): EmbeddedChunk {
  const charStart = text.indexOf(content);
  const draft: ChunkDraft = {
    sectionOrdinal,
    ordinal,
    kind: "text",
    content,
    charStart,
    charEnd: charStart + content.length,
    tokenCount: 2,
    metadata: { company: "TEST", fiscalYear: 2025 },
    heading: "Heading",
  };
  return { ...draft, contextHeader: `Test · FY2025 10-K · ${content}`, embedding: Array<number>(DIM).fill(ordinal + 1) };
}

const embedded = [
  chunk(0, 0, "Alpha.", sectionDrafts[0].text),
  chunk(0, 1, "Beta.", sectionDrafts[0].text),
  chunk(1, 2, "Gamma.", sectionDrafts[1].text),
];

async function rowsFor(tx: Queryable, documentId: string) {
  const secs = await tx.select().from(sections).where(eq(sections.documentId, documentId)).orderBy(asc(sections.ordinal));
  const chs = await tx.select().from(chunks).where(eq(chunks.documentId, documentId)).orderBy(asc(chunks.ordinal));
  return { secs, chs };
}

const docsInDomain = (tx: Queryable) => tx.select().from(documents).where(eq(documents.domain, DOMAIN));

describe("upsertDocument", () => {
  it("stores the document, its sections and its chunks linked to the right section", async () => {
    await rolledBack(async (tx) => {
      const id = await upsertDocument(tx, DOMAIN, doc, sectionDrafts, embedded);

      const [row] = await docsInDomain(tx);
      expect(row).toMatchObject({ id, sourceUri: doc.sourceUri, title: doc.title, metadata: doc.metadata });
      expect(row.contentHash).toBe(contentHash(doc));
      expect(row.contentHash).toMatch(/^[0-9a-f]{64}$/);

      const { secs, chs } = await rowsFor(tx, id);
      expect(secs.map((s) => s.path)).toEqual([["Item 1"], ["Item 7"]]);
      expect(chs.map((c) => [c.content, c.sectionId])).toEqual([
        ["Alpha.", secs[0].id],
        ["Beta.", secs[0].id],
        ["Gamma.", secs[1].id],
      ]);
      expect(chs[2]).toMatchObject({ domain: DOMAIN, contextHeader: "Test · FY2025 10-K · Gamma.", charStart: 0, charEnd: 6 });
      expect(chs[2].embedding).toHaveLength(DIM);
      expect(chs[2].embedding[0]).toBe(3);
    });
  });

  it("replaces on re-run instead of duplicating, and the cascade removes the old rows", async () => {
    await rolledBack(async (tx) => {
      const first = await upsertDocument(tx, DOMAIN, doc, sectionDrafts, embedded);
      const second = await upsertDocument(tx, DOMAIN, doc, sectionDrafts.slice(0, 1), embedded.slice(0, 2));

      expect(second).not.toBe(first);
      expect(await docsInDomain(tx)).toHaveLength(1);
      expect(await rowsFor(tx, first)).toEqual({ secs: [], chs: [] });
      const { secs, chs } = await rowsFor(tx, second);
      expect(secs).toHaveLength(1);
      expect(chs.map((c) => c.content)).toEqual(["Alpha.", "Beta."]);
    });
  });

  it("keeps the previous version when a write fails", async () => {
    await rolledBack(async (tx) => {
      const first = await upsertDocument(tx, DOMAIN, doc, sectionDrafts, embedded);
      const orphan = { ...embedded[0], sectionOrdinal: 9 };

      await expect(upsertDocument(tx, DOMAIN, doc, sectionDrafts, [orphan])).rejects.toThrow(
        "chunk 0 points at missing section 9",
      );
      const [row] = await docsInDomain(tx);
      expect(row.id).toBe(first);
      expect((await rowsFor(tx, first)).chs).toHaveLength(3);
    });
  });
});

describe("upsertIndexMeta", () => {
  it("keeps one row per domain and updates it", async () => {
    await rolledBack(async (tx) => {
      const meta = { domain: DOMAIN, embeddingModel: "model-a", embeddingDim: 768, chunkerVersion: "v1" };
      await upsertIndexMeta(tx, meta);
      await upsertIndexMeta(tx, { ...meta, embeddingModel: "model-b", chunkerVersion: "v2" });

      const rows = await tx.select().from(indexMeta).where(eq(indexMeta.domain, DOMAIN));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ embeddingModel: "model-b", embeddingDim: 768, chunkerVersion: "v2" });
    });
  });
});

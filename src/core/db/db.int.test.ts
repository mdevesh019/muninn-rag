import { and, asc, cosineDistance, eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb, getDb } from "./client";
import * as schema from "./schema";
import { chunks, documents, sections } from "./schema";

// Needs `docker compose up -d db` and `pnpm db:migrate`. Each test runs in a
// transaction that is rolled back, so the database is left as it was. Queries
// filter on DOMAIN because the database may also hold ingested data.

const DIM = 768;
const DOMAIN = "test";

/** A 768-dim vector with the given leading values and zeros after. */
function vec(...head: number[]): number[] {
  return [...head, ...Array<number>(DIM - head.length).fill(0)];
}

let client: PoolClient;
let tx: NodePgDatabase<typeof schema>;

beforeEach(async () => {
  client = await getDb().$client.connect();
  await client.query("BEGIN");
  tx = drizzle({ client, schema });
});

afterEach(async () => {
  await client.query("ROLLBACK");
  client.release();
});

afterAll(closeDb);

async function seed() {
  const [doc] = await tx
    .insert(documents)
    .values({
      domain: DOMAIN,
      sourceUri: "https://example.com/10-k",
      title: "Test 10-K",
      contentHash: "hash",
    })
    .returning();
  const [section] = await tx
    .insert(sections)
    .values({
      documentId: doc.id,
      ordinal: 0,
      path: ["Item 7", "Liquidity"],
      text: "Section text",
      metadata: { item: "7" },
    })
    .returning();

  // Inserted out of order. Against the query e0: "near" is 5·e0 (same direction,
  // different length, so distance 0), "mid" is 45° away, "far" is 90° away.
  const rows = [
    { name: "far", embedding: vec(0, 1) },
    { name: "near", embedding: vec(5) },
    { name: "mid", embedding: vec(1, 1) },
  ];
  await tx.insert(chunks).values(
    rows.map((row, i) => ({
      domain: DOMAIN,
      documentId: doc.id,
      sectionId: section.id,
      ordinal: i,
      kind: "text" as const,
      content: `Capital expenditures chunk ${row.name}`,
      contextHeader: "Test 10-K > Item 7 > Liquidity",
      charStart: 0,
      charEnd: 10,
      tokenCount: 5,
      metadata: { company: "TEST", fiscalYear: 2025, item: "7", name: row.name },
      embedding: row.embedding,
    })),
  );
}

describe("C1 schema", () => {
  it("orders chunks nearest-first by cosine distance (<=>)", async () => {
    await seed();

    const distance = cosineDistance(chunks.embedding, vec(1));
    const result = await tx
      .select({ metadata: chunks.metadata, distance })
      .from(chunks)
      .where(eq(chunks.domain, DOMAIN))
      .orderBy(asc(distance));

    expect(result.map((r) => r.metadata.name)).toEqual(["near", "mid", "far"]);
    const distances = result.map((r) => Number(r.distance));
    expect(distances[0]).toBeCloseTo(0, 6);
    expect(distances[1]).toBeCloseTo(1 - Math.SQRT1_2, 6);
    expect(distances[2]).toBeCloseTo(1, 6);
  });

  it("populates the generated tsv column from context_header and content", async () => {
    await seed();

    const [row] = await tx
      .select({ tsv: chunks.tsv })
      .from(chunks)
      .where(and(eq(chunks.domain, DOMAIN), eq(chunks.ordinal, 0)));

    // Stemmed lexemes from both the header ("liquidity") and the content ("capital").
    expect(row.tsv).toContain("'liquid'");
    expect(row.tsv).toContain("'capit'");
  });

  it("rejects a chunk kind other than text or table", async () => {
    await seed();
    const [chunk] = await tx.select().from(chunks).where(eq(chunks.domain, DOMAIN)).limit(1);
    await client.query("SAVEPOINT bad_kind");

    await expect(
      client.query("UPDATE chunks SET kind = 'image' WHERE id = $1", [chunk.id]),
    ).rejects.toThrow(/chunks_kind_check/);

    await client.query("ROLLBACK TO SAVEPOINT bad_kind");
  });
});

import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/core/db/client";
import { assertIndexCompatible } from "@/core/ingest/index-check";
import { registry } from "@/domains/registry";

// GET /api/health: 200 when the database answers and every domain's index matches
// EMBEDDING_MODEL/EMBEDDING_DIM, else 500 with the error message. Also wakes Neon
// when the page loads (PLAN.md §0).

type Status = "ok" | "error" | "skipped";

export async function GET() {
  await connection(); // request time only: never prerendered at build

  let db: Status = "error";
  let index: Status = "skipped";
  try {
    await getDb().execute(sql`select 1`);
    db = "ok";
    index = "error";
    for (const id of Object.keys(registry)) await assertIndexCompatible(id);
    index = "ok";
    return Response.json({ ok: true, db, index });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ ok: false, db, index, error: message }, { status: 500 });
  }
}

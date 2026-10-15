import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { getEnv } from "@/core/env";

import * as schema from "./schema";

// One pool per process. The same `pg` driver works for Docker locally and Neon's
// pooled URL when hosted, so switching is DATABASE_URL only (PLAN.md §0).

export type Db = NodePgDatabase<typeof schema> & { $client: Pool };

let db: Db | undefined;

/** The Drizzle client, created on first call so importing this module never touches the env. */
export function getDb(): Db {
  db ??= drizzle({
    client: new Pool({ connectionString: getEnv().DATABASE_URL }),
    schema,
  });
  return db;
}

/** Ends the pool so scripts and tests can exit. */
export async function closeDb(): Promise<void> {
  if (!db) return;
  const pool = db.$client;
  db = undefined;
  await pool.end();
}

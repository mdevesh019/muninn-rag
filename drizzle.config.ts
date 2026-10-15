import { defineConfig } from "drizzle-kit";

import { getEnv } from "./src/core/env";

// The db:* scripts load .env.local when it exists; real env vars take precedence.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/core/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: getEnv().DATABASE_URL },
  strict: true,
  verbose: true,
});

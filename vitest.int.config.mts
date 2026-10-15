import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// `pnpm test:db`: only *.int.test.ts, against DATABASE_URL (Docker locally).
// Same alias as vitest.config.mts.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.int.test.ts"],
  },
});

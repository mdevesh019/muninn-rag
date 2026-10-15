import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Same alias as tsconfig.json: `@/*` → `./src/*`.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    // Integration tests need Docker; they run via `pnpm test:db` (vitest.int.config.mts).
    exclude: ["**/node_modules/**", "**/.next/**", "learning/**", "**/*.int.test.ts"],
  },
});

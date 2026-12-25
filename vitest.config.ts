import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
    },
  },
  test: {
    environment: "node",
    // The upgrade check needs a specially prepared database; scripts/upgrade-check.sh runs it.
    exclude: [...configDefaults.exclude, ...(process.env.UPGRADE_CHECK === "true" ? [] : ["tests/upgrade/**"])],
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    restoreMocks: true,
    clearMocks: true,
  },
});

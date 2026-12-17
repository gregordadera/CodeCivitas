import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@codecivitas/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      "@codecivitas/provider-aicb": fileURLToPath(new URL("./packages/provider-aicb/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    // Temporary files of a run go into one folder, which is removed afterwards.
    globalSetup: ["./vitest.cleanup-temp.ts"],
  },
});

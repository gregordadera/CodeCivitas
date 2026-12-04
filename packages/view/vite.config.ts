import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Development page for the renderer. `pnpm --filter @codecivitas/view dev` serves it,
// `pnpm --filter @codecivitas/view build:dev` bundles it (used to check the bundle size).
// The workspace packages are taken from source, so no prior `pnpm build` is needed.
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: source("./dev"),
  resolve: {
    alias: {
      "@codecivitas/core": source("../core/src/index.ts"),
      "@codecivitas/sample": source("../sample/src/index.ts"),
    },
  },
  server: { port: 5173, strictPort: false },
  build: {
    outDir: source("./dist/dev-page"),
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1500,
  },
});

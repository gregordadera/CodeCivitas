import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { thirdPartyLicenses } from "./third-party-licenses.ts";

// Window page served by the server: `index.html` at `/`, assets under `/view/`.
// `pnpm --filter @codecivitas/view bundle` writes it to `dist/window/`, where the server finds it.
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: source("./window"),
  base: "/view/",
  plugins: [thirdPartyLicenses()],
  resolve: {
    alias: {
      "@codecivitas/core": source("../core/src/index.ts"),
    },
  },
  build: {
    outDir: source("./dist/window"),
    emptyOutDir: true,
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
});

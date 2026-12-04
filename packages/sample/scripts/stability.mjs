#!/usr/bin/env node
/**
 * The layout stability properties with many more cases than the test suite runs: 600, 2,000 and 20,000
 * types, several seeds, a dozen changes of each kind, plus the same changes laid out without a stored plan
 * (measured and printed, not asserted). Takes several minutes; not part of `pnpm test`.
 *
 *   pnpm test:stability
 */

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const result = spawnSync("pnpm", ["exec", "vitest", "run", "packages/sample/test/stability.test.ts", "--silent=false", "--reporter=verbose"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, CODECIVITAS_STABILITY: "full" },
});
process.exit(result.status ?? 1);

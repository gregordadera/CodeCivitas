// The source text of the window shell, for the tests that check how the window is written: `src/app/window.ts` and
// its parts under `src/app/window/`, in the order `startWindow` runs them (window.ts first, then each part in the order
// window.ts imports it, the context last). So a text that stood once in the one file stands once here, and two texts
// of one part keep their order.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(fileURLToPath(import.meta.url), "../../src/app");

export function readWindowSource(): string {
  const main = readFileSync(join(app, "window.ts"), "utf8");
  const parts = [...main.matchAll(/from "\.\/window\/([\w-]+)\.js"/g)].map((m) => `${m[1]}.ts`);
  const all = existsSync(join(app, "window")) ? readdirSync(join(app, "window")).filter((f) => f.endsWith(".ts")) : [];
  const rest = all.filter((f) => !parts.includes(f)).sort();
  return [main, ...[...new Set(parts), ...rest].map((f) => readFileSync(join(app, "window", f), "utf8"))].join("\n");
}

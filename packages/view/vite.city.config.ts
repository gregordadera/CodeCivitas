import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { thirdPartyLicenses } from "./third-party-licenses.ts";

// The page of a city exported as one file (`codecivitas city export`): the window page with the entry `demo/city.ts`,
// built into ONE html file that runs where it is opened, also straight from disk (`file://`), where a browser loads no
// module and no data from beside the page. So everything is inline: the script, the worker of the lens Architecture,
// the license texts, and a data block the command fills with a city. `pnpm build` writes the template to
// `dist/city/city.html`; the CLI bundle carries it.
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The file the build writes into `build.outDir`. */
export const CITY_PAGE = "city.html";

/**
 * The data block's content in the template: the command replaces it, its only occurrence in the page, by the city as
 * gzip in base64 (a sixth of its JSON; `city-file.ts` reads it).
 */
export const CITY_DATA_SLOT = "@@CODECIVITAS_CITY_DATA@@";

/** The `id`s of the data block (`city-file.ts`) and of the license texts (`demo/city.ts`). */
const DATA_ID = "codecivitas-city";
const LICENSES_ID = "codecivitas-licenses";

/**
 * Nothing from outside and nothing but the page's own scripts, by their hash. A page opened from disk has no origin to
 * trust, so nothing is allowed by origin. The worker comes from a blob the page makes (or a data URL where a browser
 * refuses that blob).
 */
export function cityPolicy(html: string): string {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = match[1]!;
    // Data blocks (a type that is no script) never run.
    const type = /\btype\s*=\s*"([^"]*)"/i.exec(attrs)?.[1]?.toLowerCase() ?? "";
    if (/\bsrc\s*=/i.test(attrs) || !["", "module", "text/javascript"].includes(type)) continue;
    // Hashed as the browser parses it: line ends as LF.
    hashes.push(`'sha256-${createHash("sha256").update(match[2]!.replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`);
  }
  return [
    "default-src 'none'",
    `script-src ${hashes.join(" ")}`,
    "worker-src blob: data:",
    // The page sets style attributes; CSS cannot load anything the policy does not allow.
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** JSON for a `<script type="application/json">` block: no `<`, so nothing in it can end the element. */
export function jsonBlock(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * A script inline in the page: `</script` would end the element early, so it becomes `<\/script`, which reads the same
 * inside the strings, templates, regular expressions and comments where a bundle has it. Refused when the browser
 * would still not end the element at its end tag (`endsInScriptData`).
 */
export function inlineScript(code: string): string {
  const out = code.replace(/<\/(script)/gi, "<\\/$1");
  if (!endsInScriptData(out)) throw new Error("city page: the bundle has <!-- followed by <script without -->, so the page could not end its script element");
  return out;
}

/**
 * Whether the browser's tokenizer, having read `text` as the content of a script element, ends the element at the
 * `</script>` after it. `<!--` enters its escaped state and `-->` leaves it; `<script` in the escaped state enters the
 * double escaped state, the one state where `</script>` does not end the element (HTML, "script data" states).
 * Assumes no `</script` in `text`.
 */
export function endsInScriptData(text: string): boolean {
  let state: "data" | "escaped" | "double" = "data";
  const delimiter = /[\t\n\f\r />]/;
  for (let i = 0; i < text.length; i++) {
    if (state === "data") {
      // The dashes of `<!--` may be those of `-->` as well (`<!-->`): read on from the first one.
      if (text.startsWith("<!--", i)) {
        state = "escaped";
        i += 1;
      }
      continue;
    }
    if (text.startsWith("-->", i)) {
      state = "data";
      i += 2;
    } else if (state === "escaped" && text[i] === "<" && text.slice(i + 1, i + 7).toLowerCase() === "script" && delimiter.test(text[i + 7] ?? "")) {
      state = "double";
      i += 6;
    }
  }
  return state !== "double";
}

/** The worker of the lens Architecture, started from the bundle itself instead of a file beside the page. */
function inlineWorker(): Plugin {
  const call = 'new Worker(new URL("./architecture-worker.ts", import.meta.url), { type: "module" })';
  return {
    name: "codecivitas-city-worker",
    enforce: "pre",
    transform(code, id) {
      if (!id.replace(/\\/g, "/").endsWith("/src/app/window.ts")) return null;
      if (!code.includes(call)) throw new Error("city page: the window starts its worker in another way now; inline it there");
      return `import CityArchitectureWorker from "./architecture-worker.ts?worker&inline";\n${code.replace(call, "new CityArchitectureWorker()")}`;
    },
  };
}

function cityPage(): Plugin[] {
  return [
    {
      name: "codecivitas-city-entry",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const entry = '<script type="module" src="./main.ts"></script>';
          if (!html.includes(entry)) throw new Error("city page: the window page has no entry to replace");
          return html.replace(entry, '<script type="module" src="../demo/city.ts"></script>');
        },
      },
    },
    {
      // After the files are written: the one script goes into the page, with the data block and the licenses, and
      // every other file goes.
      name: "codecivitas-city-one-file",
      apply: "build",
      writeBundle(options, bundle) {
        const dir = options.dir!;
        const chunks = Object.values(bundle).filter((f) => f.type === "chunk");
        const others = Object.keys(bundle).filter((f) => bundle[f]!.type === "asset" && f !== "index.html" && f !== "THIRD_PARTY_LICENSES.txt");
        if (chunks.length !== 1 || others.length > 0) throw new Error(`city page: expected one script and no other file, got ${Object.keys(bundle).join(", ")}`);
        const chunk = chunks[0]!;
        let html = readFileSync(join(dir, "index.html"), "utf8");
        const tag = new RegExp(`\\s*<script type="module" crossorigin src="\\./${chunk.fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"></script>`);
        if (!tag.test(html)) throw new Error("city page: the page does not load its script as expected");
        html = html.replace(tag, "");
        if (/<script\b[^>]*\bsrc\s*=|<link\b[^>]*\b(stylesheet|modulepreload)\b/i.test(html)) throw new Error("city page: the page still loads a file");

        const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
        const licenses = {
          LICENSE: read(source("../../LICENSE")),
          NOTICE: read(source("../../NOTICE")),
          "THIRD_PARTY_LICENSES.txt": read(join(dir, "THIRD_PARTY_LICENSES.txt")),
        };
        const body = [
          `<script type="application/gzip" id="${DATA_ID}" data-encoding="base64">${CITY_DATA_SLOT}</script>`,
          `<script type="application/json" id="${LICENSES_ID}">${jsonBlock(licenses)}</script>`,
          `<script type="module">${inlineScript(chunk.code)}</script>`,
        ].join("\n    ");
        if (!/<\/body>/.test(html)) throw new Error("city page: the window page has no body to end");
        html = html.replace(/<\/body>/, () => `  ${body}\n  </body>`);
        // The policy stands before the first script; an empty icon keeps the browser from asking for one.
        const head = `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${cityPolicy(html)}" />\n    <meta name="referrer" content="no-referrer" />\n    <meta name="generator" content="CodeCivitas city export" />\n    <link rel="icon" href="data:," />`;
        if (!/<meta charset="utf-8"\s*\/?>/i.test(html)) throw new Error("city page: the window page has no charset to stand after");
        html = html.replace(/<meta charset="utf-8"\s*\/?>/i, () => head);
        if (html.split(CITY_DATA_SLOT).length !== 2) throw new Error("city page: the data slot must stand exactly once in the page");

        for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
        writeFileSync(join(dir, CITY_PAGE), html);
        console.log(`city page: ${CITY_PAGE}, ${(statSync(join(dir, CITY_PAGE)).size / 1024 / 1024).toFixed(2)} MB`);
      },
    },
  ];
}

export default defineConfig({
  root: source("./window"),
  base: "./",
  publicDir: false,
  plugins: [thirdPartyLicenses(), inlineWorker(), ...cityPage()],
  resolve: {
    alias: {
      "@codecivitas/core": source("../core/src/index.ts"),
    },
  },
  build: {
    outDir: source("./dist/city"),
    emptyOutDir: true,
    target: "es2022",
    // No source maps: they would carry the paths of the build machine.
    sourcemap: false,
    modulePreload: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 8000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});

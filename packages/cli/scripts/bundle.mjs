// Builds the installable package `codecivitas` into dist/:
//
//   dist/cli.js                 the command (from build/main.js, which `tsc -b` writes), with server, core,
//                               provider-aicb, sample and the npm dependencies bundled in: the package has none
//   dist/model-thread.js        the model worker thread of the server, loaded beside the bundle by name
//   dist/*-<hash>.js            chunks the entries share
//   dist/THIRD_PARTY_LICENSES.txt  the npm packages inside the bundle, with their license texts
//   dist/window/                the built window of packages/view (`pnpm build` bundles it first), without source maps
//   dist/city.html              the page template of `codecivitas city export` (packages/view, vite.city.config.ts)
//   dist/schema/                the JSON Schemas of the public formats (`schema/` of the repository), for `codecivitas validate`
//
// and copies LICENSE from the repository root. Run after `tsc -b` and the view bundle (`pnpm build` does all three).
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkg, "..", "..");
const serverDist = join(repo, "packages", "server", "dist");
const windowDist = join(repo, "packages", "view", "dist", "window");
const cityPage = join(repo, "packages", "view", "dist", "city", "city.html");
const out = join(pkg, "dist");

const ALLOWED = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);

for (const [what, file] of [
  ["the compiled command (run tsc -b)", join(pkg, "build", "main.js")],
  ["the compiled server (run tsc -b)", join(serverDist, "model-thread.js")],
  ["the built window (run pnpm --filter @codecivitas/view bundle)", join(windowDist, "index.html")],
  ["the page template of city export (run pnpm --filter @codecivitas/view bundle)", cityPage],
]) {
  if (!existsSync(file)) {
    console.error(`bundle: ${what} is missing: ${relative(repo, file)}`);
    process.exit(1);
  }
}

const started = performance.now();
rmSync(out, { recursive: true, force: true });

const licenses = new Map();

const bundle = await rolldown({
  input: {
    cli: join(pkg, "build", "main.js"),
    // The server starts this as a worker thread by file name next to its own module (`new URL("./model-thread.js", import.meta.url)`).
    "model-thread": join(serverDist, "model-thread.js"),
  },
  platform: "node",
  // ws loads these native helpers when present and does without them otherwise.
  external: ["bufferutil", "utf-8-validate"],
  logLevel: "warn",
  plugins: [
    {
      name: "codecivitas-third-party-licenses",
      generateBundle(_options, output) {
        for (const chunk of Object.values(output)) {
          if (chunk.type !== "chunk") continue;
          for (const id of chunk.moduleIds) {
            const dir = packageDir(id);
            if (dir && existsSync(join(dir, "package.json"))) licenses.set(dir, readPackage(dir));
          }
        }
      },
    },
  ],
});
await bundle.write({
  dir: out,
  format: "esm",
  entryFileNames: "[name].js",
  // All chunks in one folder, so that `import.meta.url` of any of them finds the worker files beside it.
  chunkFileNames: "[name]-[hash].js",
  sourcemap: false,
  minify: false,
  comments: { legal: true },
});
await bundle.close();

writeLicenses([...licenses.values()]);

// The window, without source maps (6 MB of the 8): the package serves the page, nobody debugs the bundle from it.
cpSync(windowDist, join(out, "window"), { recursive: true, filter: (src) => !src.endsWith(".map") });
for (const file of walk(join(out, "window"))) {
  if (!/\.(js|css)$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  const stripped = text.replace(/\n?\/[/*]# sourceMappingURL=\S+?(\s*\*\/)?\s*$/, "\n");
  if (stripped !== text) writeFileSync(file, stripped);
}

// The schemas of the public formats, for `codecivitas validate` and for whoever wants them without the repository.
mkdirSync(join(out, "schema"), { recursive: true });
for (const file of readdirSync(join(repo, "schema"))) {
  if (file.endsWith(".schema.json")) copyFileSync(join(repo, "schema", file), join(out, "schema", file));
}

// One file that carries the window, its worker and the license texts inline; the command fills in a city.
copyFileSync(cityPage, join(out, "city.html"));

copyFileSync(join(repo, "LICENSE"), join(pkg, "LICENSE"));

const files = [...walk(out)];
const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
console.log(`bundle: dist/ with ${files.length} files, ${(bytes / 1e6).toFixed(2)} MB, ${licenses.size} npm packages inside, in ${((performance.now() - started) / 1000).toFixed(1)} s`);

// --- helpers --------------------------------------------------------------------------------------

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

/** The package directory of a module path inside `node_modules`, or null for the workspace's own sources. */
function packageDir(id) {
  const path = id.replace(/^\0/, "").split("?")[0].replace(/\\/g, "/");
  const at = path.lastIndexOf("/node_modules/");
  if (at < 0) return null;
  const rest = path.slice(at + "/node_modules/".length).split("/");
  if (rest[0].startsWith("@codecivitas")) return null;
  const depth = rest[0].startsWith("@") ? 2 : 1;
  return path.slice(0, at + "/node_modules/".length) + rest.slice(0, depth).join("/");
}

function readPackage(dir) {
  const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const license = typeof meta.license === "string" ? meta.license : "";
  const file = readdirSync(dir).find((f) => /^licen[cs]e(\.(md|txt))?$/i.test(f));
  const text = file ? readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trim() : "";
  if (!ALLOWED.has(license)) throw new Error(`bundle: ${meta.name} has license "${license || "none"}", not in the allow list`);
  if (!text) throw new Error(`bundle: ${meta.name} ships no license file`);
  return { name: String(meta.name), version: String(meta.version), license, homepage: typeof meta.homepage === "string" ? meta.homepage : undefined, text };
}

function writeLicenses(packages) {
  if (packages.length === 0) throw new Error("bundle: no npm package found in the bundle");
  const unique = new Map(packages.map((p) => [`${p.name}@${p.version}`, p]));
  const sorted = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));
  const rule = "-".repeat(78);
  const parts = [
    "Third-party software in the CodeCivitas command",
    "",
    "dist/cli.js and the files beside it contain code from the packages below. Each is listed with its license text",
    "as shipped in the package. The window has its own list in dist/window/THIRD_PARTY_LICENSES.txt. This file is",
    "generated at build time (packages/cli/scripts/bundle.mjs).",
    "",
    "Packages:",
    ...sorted.map((p) => `  ${p.name} ${p.version} (${p.license})`),
  ];
  for (const p of sorted) {
    parts.push("", rule, `${p.name} ${p.version}`, `License: ${p.license}`);
    if (p.homepage) parts.push(`Homepage: ${p.homepage}`);
    parts.push("", p.text);
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "THIRD_PARTY_LICENSES.txt"), parts.join("\n") + "\n");
}


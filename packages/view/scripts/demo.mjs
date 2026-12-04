// Builds the static online demo into packages/view/dist/demo/ (`pnpm build:demo` compiles the packages first):
//
//   index.html, assets/            the window page with the demo bridge (vite.demo.config.ts)
//   data/                          the sample city as a server told it (demo-data.mjs)
//   LICENSE, NOTICE                from the repository root
//   THIRD_PARTY_LICENSES.txt       the npm packages inside the page, written by the build
//
// Fails when a file of the folder names a path, the user or the machine of the build. `--serve [port]` builds nothing
// and serves the folder under /CodeCivitas/demo/ on this machine, to look at it.
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { extname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { writeDemoData } from "./demo-data.mjs";

const view = fileURLToPath(new URL("..", import.meta.url));
const repo = join(view, "..", "..");
const out = join(view, "dist", "demo");

/** All files of a folder, as paths relative to it with `/`. */
export function filesOf(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesOf(join(dir, e.name), base) : [relative(base, join(dir, e.name)).split(sep).join("/")]));
}

/** What no file of the demo may contain: the paths, the user and the machine of the build, in any spelling. */
export function localNames(extra = []) {
  const paths = [repo, homedir(), tmpdir(), ...extra].map((p) => p.replace(/[\\/]+$/, ""));
  const spellings = paths.flatMap((p) => [p, p.replaceAll("\\", "/"), p.replaceAll("\\", "\\\\")]);
  const user = userInfo().username;
  const names = [...spellings, `Users\\${user}`, `Users/${user}`, `/home/${user}/`, "codecivitas-demo-"];
  // A short machine name would match ordinary words.
  if (hostname().length >= 6) names.push(hostname());
  return [...new Set(names.filter((n) => n.length >= 6).map((n) => n.toLowerCase()))];
}

/** The files that contain one of `names`. */
export function leaks(dir, names) {
  return filesOf(dir).flatMap((file) => {
    const text = readFileSync(join(dir, file), "utf8").toLowerCase();
    return names.filter((n) => text.includes(n)).map((n) => `${file}: ${n}`);
  });
}

async function compiled(path) {
  const file = join(repo, "packages", path);
  if (!existsSync(file)) throw new Error(`demo: ${relative(repo, file)} is missing; run "pnpm build:demo"`);
  return import(pathToFileURL(file).href);
}

/**
 * Writes the whole folder into `out`: the page, the data and the license files, then looks for traces of this
 * machine. `deps` are the functions of the packages (`writeDemoData`): the build passes the compiled ones, the test
 * their sources.
 */
export async function buildDemo(out, deps) {
  const { build: vite } = await import("vite");
  await vite({ configFile: join(view, "vite.demo.config.ts"), logLevel: "warn", build: { outDir: out, emptyOutDir: true } });
  const { root } = await writeDemoData(out, deps);
  for (const file of ["LICENSE", "NOTICE"]) copyFileSync(join(repo, file), join(out, file));

  const found = leaks(out, localNames([root]));
  if (found.length > 0) throw new Error(["demo: the folder names this machine:", ...found.slice(0, 10)].join("\n  "));
}

async function build() {
  const started = performance.now();
  const [core, server, sample, demoTour, demoData] = await Promise.all([
    compiled("core/dist/index.js"),
    compiled("server/dist/index.js"),
    compiled("cli/build/sample.js"),
    compiled("view/dist/bridge/demo-tour.js"),
    compiled("view/dist/bridge/demo-data.js"),
  ]);
  await buildDemo(out, {
    CodeCivitasServer: server.CodeCivitasServer,
    serverVersion: server.SERVER_VERSION,
    ensureSample: sample.ensureSample,
    churnState: core.churnState,
    encodeChurn: core.encodeChurn,
    demoTour: demoTour.demoTour,
    demoMembers: demoData.demoMembers,
    demoGraph: demoData.demoGraph,
    chunkOf: demoData.chunkOf,
    DEMO_FORMAT: demoData.DEMO_FORMAT,
  });

  const files = filesOf(out);
  const size = files.reduce((n, f) => n + statSync(join(out, f)).size, 0);
  const packed = files.reduce((n, f) => n + gzipSync(readFileSync(join(out, f))).length, 0);
  const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;
  console.log(`demo: ${relative(repo, out)} with ${files.length} files, ${mb(size)} (${mb(packed)} gzipped), in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8", "": "text/plain; charset=utf-8" };

/** A plain static file server under a sub-path, on the loopback interface. */
function serve(port) {
  const prefix = "/CodeCivitas/demo/";
  if (!existsSync(join(out, "index.html"))) throw new Error('demo: nothing built yet; run "pnpm build:demo"');
  createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (!path.startsWith(prefix)) {
      res.writeHead(path === "/" || `${path}/` === prefix ? 302 : 404, { location: prefix });
      return res.end();
    }
    const file = normalize(join(out, path.slice(prefix.length) || "index.html"));
    if (!file.startsWith(out + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  }).listen(port, "127.0.0.1", () => console.log(`demo: http://127.0.0.1:${port}${prefix}  (Ctrl+C ends)`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const at = process.argv.indexOf("--serve");
  if (at >= 0) serve(Number(process.argv[at + 1]) || 4173);
  else await build();
}

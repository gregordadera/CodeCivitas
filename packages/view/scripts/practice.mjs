// Writes the practice city of the interface guide ("Learn the interface") beside the built window:
//
//   packages/view/dist/window/sample/data/    a small sample city as a server told it (`demo-data.mjs`)
//
// The window of a real solution opens it in a tab of its own (`/view/index.html?guide=`), where the page runs on the
// demo bridge: no socket, nothing saved, so practising never touches the solution, its files or the agent chat.
// Smaller than the online demo (some hundred types instead of 2,000), so the package stays small and the city is
// there at once. `pnpm --filter @codecivitas/view bundle` runs it after the window build (after `tsc -b`).
//
// Fails when a file of the folder names a path, the user or the machine of the build.
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeDemoData } from "./demo-data.mjs";
import { filesOf, leaks, localNames } from "./demo.mjs";

const view = fileURLToPath(new URL("..", import.meta.url));
const repo = join(view, "..", "..");

/** Types of the practice city: enough for districts, relations and the special places, small enough to ship. */
export const PRACTICE_TYPES = 360;
/** The folder below the window that holds the city; the page reads `sample/data/…` relative to itself. */
export const PRACTICE_FOLDER = "sample";

/**
 * The sample workspace of the practice city under `home`, as `ensureSample` of the command line writes the big one:
 * the solution file, C#-like sources and the model. `deps` hands in the sample package.
 */
function practiceSample(deps) {
  return (home) => {
    const root = join(home, "sample");
    rmSync(root, { recursive: true, force: true });
    const generated = deps.generateModel({ types: PRACTICE_TYPES, shape: "layered", name: "Sample", special: true });
    generated.source.solution = join(root, "Sample.slnx");
    mkdirSync(root, { recursive: true });
    writeFileSync(generated.source.solution, deps.sampleSolution(generated));
    for (const [path, text] of deps.sampleSources(generated)) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    const model = join(root, "Sample.model.json");
    writeFileSync(model, JSON.stringify(generated));
    return { model, written: true };
  };
}

/**
 * Writes `<windowDir>/sample/` and checks it for traces of this machine. Returns the number of files and their size.
 * `deps` are the functions of the packages: the build passes the compiled ones, the test their sources.
 */
export async function buildPractice(windowDir, deps) {
  const out = join(windowDir, PRACTICE_FOLDER);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const { root } = await writeDemoData(out, { ...deps, ensureSample: practiceSample(deps) });
  const found = leaks(out, localNames([root]));
  if (found.length > 0) throw new Error(["practice: the folder names this machine:", ...found.slice(0, 10)].join("\n  "));
  const files = filesOf(out);
  return { files: files.length, bytes: files.reduce((n, f) => n + statSync(join(out, f)).size, 0) };
}

async function compiled(path) {
  const file = join(repo, "packages", path);
  if (!existsSync(file)) throw new Error(`practice: ${relative(repo, file)} is missing; run "tsc -b" first`);
  return import(pathToFileURL(file).href);
}

async function build() {
  const started = performance.now();
  const windowDir = join(view, "dist", "window");
  if (!existsSync(join(windowDir, "index.html"))) throw new Error("practice: the window is not built; run the view bundle first");
  const [core, server, sample, demoTour, demoData] = await Promise.all([
    compiled("core/dist/index.js"),
    compiled("server/dist/index.js"),
    compiled("sample/dist/index.js"),
    compiled("view/dist/bridge/demo-tour.js"),
    compiled("view/dist/bridge/demo-data.js"),
  ]);
  const { files, bytes } = await buildPractice(windowDir, {
    CodeCivitasServer: server.CodeCivitasServer,
    serverVersion: server.SERVER_VERSION,
    generateModel: sample.generateModel,
    sampleSolution: sample.sampleSolution,
    sampleSources: sample.sampleSources,
    churnState: core.churnState,
    encodeChurn: core.encodeChurn,
    demoTour: demoTour.demoTour,
    demoMembers: demoData.demoMembers,
    demoGraph: demoData.demoGraph,
    chunkOf: demoData.chunkOf,
    DEMO_FORMAT: demoData.DEMO_FORMAT,
  });
  console.log(`practice: ${relative(repo, join(windowDir, PRACTICE_FOLDER))} with ${files} files, ${(bytes / 1024 / 1024).toFixed(2)} MB, in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) await build();

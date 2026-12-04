#!/usr/bin/env node
/**
 * Where the time goes when a solution is opened: the phases from the model to the encoded city package, for the
 * sample presets (seed 7). Run `pnpm build` first.
 *
 *   node packages/core/scripts/build-phases.mjs                     # S, M and L, 7 runs each
 *   node packages/core/scripts/build-phases.mjs --preset L --runs 9
 *   node packages/core/scripts/build-phases.mjs --base <dir>        # A/B: another build of core (its dist directory)
 *
 * Phases: checkModel, buildSymbolIndex (what the server does before the build), normalizeModel, deriveModel,
 * layoutCity, readUsage, attachUsage, attachLensData, encodeCity (what `buildCity` and the store do), and a second
 * layout with the plan of the first. One warm-up run, then the median and the 10th to 90th percentile. With `--base`
 * both builds run in the same process, interleaved run by run, so that the load of other processes hits both alike.
 */
import { pathToFileURL } from "node:url";
import path from "node:path";
import os from "node:os";

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const runs = Number(arg("runs") ?? 7);
const presets = (arg("preset") ?? "S,M,L").split(",");
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const load = async (dist) => ({
  core: await import(pathToFileURL(path.join(dist, "index.js")).href),
  usageCity: await import(pathToFileURL(path.join(dist, "usage-city.js")).href),
  lensData: await import(pathToFileURL(path.join(dist, "lens-data.js")).href),
});
const sides = {};
if (arg("base")) sides.base = await load(path.resolve(arg("base")));
sides.new = await load(path.join(here, "../dist"));
const { generateModel, PRESETS } = await import(pathToFileURL(path.join(here, "../../sample/dist/index.js")).href);

const sorted = (a) => [...a].sort((x, y) => x - y);
const median = (a) => sorted(a)[Math.floor(a.length / 2)];
const quantile = (a, p) => sorted(a)[Math.min(a.length - 1, Math.floor(p * a.length))];

function phases({ core, usageCity, lensData }, model) {
  const t = {};
  let a = performance.now();
  const lap = (k) => {
    const b = performance.now();
    t[k] = b - a;
    a = b;
  };
  core.checkModel(model);
  lap("checkModel");
  core.buildSymbolIndex(model);
  lap("symbolIndex");
  const normalized = core.normalizeModel(model);
  lap("normalize");
  const derived = core.deriveModel(normalized);
  lap("derive");
  const options = { friends: core.friendLinks(model), abroad: core.abroadInput(model) };
  const layout = core.layoutCity(derived, options);
  lap("layout");
  const usage = core.readUsage(model);
  lap("readUsage");
  usageCity.attachUsage(layout.city, model, usage, normalized);
  lap("attachUsage");
  lensData.attachLensData(layout.city, model, derived);
  lap("lensData");
  core.encodeCity(layout.city);
  lap("encodeCity");
  t["buildCity + encode"] = t.normalize + t.derive + t.layout + t.readUsage + t.attachUsage + t.lensData + t.encodeCity;
  t["all of it"] = t["buildCity + encode"] + t.checkModel + t.symbolIndex;
  a = performance.now();
  core.layoutCity(derived, { ...options, plan: layout.plan });
  lap("layout with plan");
  return t;
}

console.log(`node ${process.version}, ${os.cpus()[0]?.model ?? "cpu"}, ${os.cpus().length} threads; ${runs} runs after a warm-up, median (p10..p90) in ms`);
for (const preset of presets) {
  const model = generateModel({ ...PRESETS[preset], seed: 7 });
  const names = Object.keys(sides);
  const times = Object.fromEntries(names.map((n) => [n, {}]));
  for (let r = 0; r <= runs; r++) {
    for (const n of r % 2 === 0 ? names : [...names].reverse()) {
      const t = phases(sides[n], model);
      if (r > 0) for (const [k, v] of Object.entries(t)) (times[n][k] ??= []).push(v);
    }
  }
  console.log(`\n${preset}: ${model.types.length} types, ${model.edges.length} edges, ${model.members?.length ?? 0} members`);
  const cell = (a) => `${median(a).toFixed(1)} (${quantile(a, 0.1).toFixed(0)}..${quantile(a, 0.9).toFixed(0)})`.padStart(22);
  console.log(`  ${"phase".padEnd(20)}${names.map((n) => n.padStart(22)).join("")}${sides.base ? "  change" : ""}`);
  for (const k of Object.keys(times.new)) {
    const change = sides.base ? `  ${(((median(times.new[k]) - median(times.base[k])) / median(times.base[k])) * 100).toFixed(0).padStart(5)} %` : "";
    console.log(`  ${k.padEnd(20)}${names.map((n) => cell(times[n][k])).join("")}${change}`);
  }
}

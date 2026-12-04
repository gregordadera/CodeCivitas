#!/usr/bin/env node
/**
 * Measures the way from a model to a city for the presets.
 *
 *   node packages/sample/dist/bench.js            # S, M and L
 *   node packages/sample/dist/bench.js --preset M --runs 5
 *   node packages/sample/dist/bench.js --no-abroad      # without harbour, neighbour countries, border crossings
 *
 * Reported per preset: normalize, derive, layout (fresh and with the plan of the previous run), and arc
 * queries (median and slowest over a fixed set of foci). Times are the median over `--runs` runs.
 */
import {
  abroadInput,
  checkCity,
  deriveModel,
  layoutCity,
  normalizeModel,
  queryArcs,
  NodeKind,
  type ArcQuery,
  type Derived,
} from "@codecivitas/core";
import { generateModel, PRESETS, type PresetName } from "./generator.js";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function time<T>(runs: number, work: () => T): { ms: number; result: T } {
  const times: number[] = [];
  let result!: T;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    result = work();
    times.push(performance.now() - start);
  }
  return { ms: median(times), result };
}

/** A fixed, spread-out set of foci: the landmarks (hubs, the expensive case), every n-th type, some districts and cities. */
function arcQueries(derived: Derived): { name: string; query: ArcQuery }[] {
  const { model, hierarchy: h } = derived;
  const id = (t: number) => model.strings[model.types.id[t]!]!;
  const queries: { name: string; query: ArcQuery }[] = [];
  const hubs = [...derived.landmarks].slice(0, 10).map(id);
  const step = Math.max(1, Math.floor(model.types.count / 40));
  const spread: string[] = [];
  for (let t = 0; t < model.types.count; t += step) spread.push(id(t));
  for (const from of [...hubs, ...spread]) {
    queries.push({ name: "building, both, depth 1, collapse city", query: { from: [from], direction: "both", depth: 1, collapse: "city" } });
    queries.push({ name: "building, both, depth 2, collapse district", query: { from: [from], direction: "both", depth: 2, collapse: "district" } });
  }
  const districts: string[] = [];
  const cities: string[] = [];
  for (let g = 0; g < h.count; g++) {
    if (h.kind[g] === NodeKind.District && districts.length < 20 && g % 7 === 0) districts.push(h.id[g]!);
    if (h.kind[g] === NodeKind.City && cities.length < 20) cities.push(h.id[g]!);
  }
  for (const from of districts) queries.push({ name: "district, both, depth 1, collapse city", query: { from: [from], direction: "both", depth: 1, collapse: "city" } });
  for (const from of cities) queries.push({ name: "city, both, depth 1, collapse city", query: { from: [from], direction: "both", depth: 1, collapse: "city" } });
  if (hubs[0]) queries.push({ name: "hub, both, depth 3, no collapse (worst case)", query: { from: [hubs[0]], direction: "both", depth: 3, collapse: "building" } });
  return queries;
}

function run(preset: PresetName, runs: number, withAbroad: boolean): void {
  const generated = time(1, () => generateModel({ ...PRESETS[preset], members: false }));
  const model = generated.result;
  const normalized = time(runs, () => normalizeModel(model));
  const derived = time(runs, () => deriveModel(normalized.result));
  // With the land abroad as `buildCity` lays it (harbour, neighbour countries, border crossings); `--no-abroad` without.
  const abroad = withAbroad ? abroadInput(model) : null;
  const fresh = time(runs, () => layoutCity(derived.result, { abroad }));
  const again = time(runs, () => layoutCity(derived.result, { plan: fresh.result.plan, abroad }));
  const problems = checkCity(fresh.result.city);

  const byName = new Map<string, number[]>();
  for (const { name, query } of arcQueries(derived.result)) {
    const t = time(Math.max(3, runs), () => queryArcs(derived.result, query));
    const list = byName.get(name) ?? [];
    list.push(t.ms);
    byName.set(name, list);
  }

  const { city } = fresh.result;
  const f = (ms: number) => ms.toFixed(1).padStart(8);
  console.log(`\nPreset ${preset}: ${model.projects.length} projects, ${model.types.length} types, ${model.edges.length} edges (generated in ${generated.ms.toFixed(0)} ms)`);
  console.log(`  normalize        ${f(normalized.ms)} ms`);
  console.log(`  derive           ${f(derived.ms)} ms`);
  console.log(`  layout, fresh    ${f(fresh.ms)} ms`);
  console.log(`  layout, plan     ${f(again.ms)} ms`);
  console.log(`  total, fresh     ${f(normalized.ms + derived.ms + fresh.ms)} ms`);
  for (const [name, times] of byName) console.log(`  arcs: ${name.padEnd(46)} median ${f(median(times))} ms, slowest ${f(Math.max(...times))} ms (${times.length} queries)`);
  console.log(`  city: ${city.nodeCount} nodes, ${Math.round(city.bounds.maxX)} m x ${Math.round(city.bounds.maxZ)} m, max rank ${derived.result.maxRank}, ${derived.result.landmarks.length} landmarks, height cap ${derived.result.locCap} lines`);
  const a = city.abroad;
  if (a) console.log(`  abroad: ${a.packages.length} packages${a.harbour ? ` in a harbour of ${a.harbour.w} m x ${a.harbour.d} m` : ""}, ${a.countries.length} countries, ${a.gates.length} border crossings, ${a.roads.length} roads (${a.unrouted} unrouted)`);
  console.log(`  checkCity: ${problems.length === 0 ? "ok" : `${problems.length} problems, first: ${problems[0]}`}`);
}

function main(argv: string[]): void {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const runs = Number(arg("runs") ?? 5);
  const preset = arg("preset") as PresetName | undefined;
  if (preset !== undefined && !(preset in PRESETS)) throw new Error(`Unknown preset "${preset}". Use one of: ${Object.keys(PRESETS).join(", ")}`);
  console.log(`node ${process.version}, ${runs} runs each, median`);
  const withAbroad = !argv.includes("--no-abroad");
  for (const p of preset ? [preset] : (["S", "M", "L"] as const)) run(p, runs, withAbroad);
}

main(process.argv.slice(2));

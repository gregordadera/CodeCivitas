/**
 * The lens Path (`lens-path.ts`): the question `gate`, the ways from the nearest gates, other roots and tests; and
 * the side projects whose gates come after those of the application.
 */

import type { CityPackage } from "./city.js";
import { gatesOf, isGateKind, startAt, type Start, type StartKind } from "./lens-gates.js";
import { cityGraph, kindMask, type CityGraph } from "./lens-graph.js";
import { buildingsOf, idMap, isStartGate, kindsOf, marksOf, pathGraphOf } from "./lens-path-graph.js";
import { nodeDist, search, wayOf, type Search } from "./lens-path-search.js";
import { GATE_VARIANTS, GATE_WAY_VARIANTS, PATH_WAYS, type GateResult, type PathOptions, type PathWay, type StartWay } from "./lens-path-types.js";
import { repeatedNode, simpleWays } from "./lens-path-ways.js";

/**
 * The word of a side project by its name, or null: a project named `*.Probes.*`, `*.Tools`, `*.Samples`,
 * `*.Benchmarks` (and the like) holds programs beside the application. At the same distance the lens Path prefers a
 * gate of the application (UI, Console, Web, Host, Api ...) to one of a side project, and names the nearest one outside
 * side projects when only those are nearest.
 */
export function sideProjectWord(project: string): string | null {
  for (const part of project.split(/[.\-_ ]/)) {
    const w = SIDE_PROJECT_WORDS[part.toLowerCase()];
    if (w) return w;
  }
  return null;
}

const SIDE_PROJECT_WORDS: Readonly<Record<string, string>> = {
  probe: "probe",
  probes: "probe",
  tool: "tool",
  tools: "tool",
  sample: "sample",
  samples: "sample",
  example: "example",
  examples: "example",
  demo: "demo",
  demos: "demo",
  benchmark: "benchmark",
  benchmarks: "benchmark",
  bench: "benchmark",
  playground: "playground",
  sandbox: "sandbox",
  experiment: "experiment",
  experiments: "experiment",
  spike: "spike",
  spikes: "spike",
  prototype: "prototype",
  prototypes: "prototype",
};

/** Name parts of the projects of an application that is run: their gates come first at the same distance. */
const MAIN_PROJECT_PARTS = new Set(["ui", "console", "cli", "web", "host", "api", "app", "server", "desktop", "wpf", "winforms", "maui", "blazor", "service", "worker", "gui"]);

/** The side project a gate's way starts in (`sideProjectWord`), or null: its word and the project's label. */
export function sideGateOf(city: CityPackage, g: StartWay): { word: string; project: string } | null {
  const c = g.way.stations[0]?.city ?? -1;
  if (c < 0) return null;
  const project = city.strings[city.labelRef[c]!]!;
  const word = sideProjectWord(project);
  return word ? { word, project } : null;
}

/** 0 for a gate of the application by its project's name, 2 for a side project, 1 otherwise. */
function projectStanding(project: string): number {
  if (sideProjectWord(project) !== null) return 2;
  return project.split(/[.\-_ ]/).some((p) => MAIN_PROJECT_PARTS.has(p.toLowerCase())) ? 0 : 1;
}

/** The ways from the nearest gates to `toId` (a type, or all types below a district or city). */
export function pathFromGates(city: CityPackage, toId: string, options: PathOptions = {}, graph: CityGraph | null = cityGraph(city)): GateResult {
  const kinds = kindsOf(options);
  const nodeOfId = graph?.nodeOfId ?? idMap(city);
  const b = buildingsOf(city, nodeOfId, toId);
  const gates = gatesOf(city);
  const result: GateResult = {
    mode: "gate",
    available: graph !== null,
    unknown: b ? [] : [toId],
    kinds,
    to: b?.buildings ?? [],
    toNode: b?.node ?? null,
    self: null,
    test: false,
    gates: [],
    roots: [],
    tests: [],
    entered: [],
    enteredSelf: false,
    reached: { gates: 0, roots: 0, tests: 0, entered: 0 },
    gateCount: gates?.total.gates ?? 0,
  };
  if (!b || b.buildings.length === 0 || !gates) return result;
  for (const v of b.buildings) {
    const s = startAt(gates, v);
    if (s && (!result.self || (isGateKind(s.kind) && !isGateKind(result.self.kind)))) result.self = s;
  }
  result.test = b.buildings.every((v) => gates.test[v] === 1);
  if (result.test) return result;
  result.enteredSelf = b.buildings.some((v) => gates.topLevel?.entered.includes(v) === true);
  if (!graph) return result;
  const pg = pathGraphOf(city, graph);
  const mask = kindMask(kinds);
  const inSelection = marksOf(pg.n, b.buildings);
  // Backward from the selection with labels, as deep as it goes: tests are starts and never stations in the middle.
  const s = search(pg, b.buildings, { out: false, mask, k: 1, noExpand: gates.test });
  type Candidate = { v: number; d: number; st: number; score: number; start: Start | null; way?: PathWay };
  const candidates: Candidate[] = [];
  // A start whose best walk passes a type twice may still have a way: certain only after the split below.
  const unsure: { v: number; twice: number }[] = [];
  // The types top-level statements most likely start: starts as well, after the gates.
  const entered = new Uint8Array(pg.n);
  for (const v of gates.topLevel?.entered ?? []) entered[v] = 1;
  const kindOf = (v: number): "gates" | "roots" | "tests" | "entered" => {
    const start = startAt(gates, v);
    return start ? (isGateKind(start.kind) ? "gates" : "roots") : gates.test[v] ? "tests" : "entered";
  };
  const stamp = new Int32Array(pg.n);
  let mark = 0;
  // The best label of a start (one per state) and the node its walk passes twice, without building the way.
  const bestOf = (t: Search, v: number): { st: number; score: number; twice: number } | null => {
    const d = nodeDist(t, v);
    if (d < 1) return null;
    let st = -1;
    for (const x of [2 * v, 2 * v + 1]) if (t.layer[x] === d + 1 && t.labels[x]! > 0 && (st < 0 || t.score[x]! < t.score[st]!)) st = x;
    if (st < 0) return null;
    mark++;
    let twice = -1;
    for (let x = st, l = 0; x >= 0 && twice < 0; ) {
      const node = x >> 1;
      if (stamp[node] === mark) twice = node;
      stamp[node] = mark;
      const i = x * t.k + l;
      l = t.predLabel[i]!;
      x = t.pred[i]!;
    }
    return { st, score: t.score[st]!, twice };
  };
  for (let v = 0; v < pg.n; v++) {
    if (inSelection[v] || s.layer[2 * v]! + s.layer[2 * v + 1]! === 0) continue;
    const start = startAt(gates, v);
    if (!start && !gates.test[v] && !entered[v]) continue;
    const best = bestOf(s, v);
    if (!best) continue;
    candidates.push({ v, d: nodeDist(s, v), st: best.st, score: best.score, start });
    if (best.twice < 0) result.reached[kindOf(v)]++;
    else unsure.push({ v, twice: best.twice });
  }
  // At the same distance a gate of the application before one of a side project.
  const standingOf = new Map<number, number>();
  const standing = (v: number): number => {
    const c = graph.cityOf[v]!;
    if (c < 0) return 1;
    let s = standingOf.get(c);
    if (s === undefined) standingOf.set(c, (s = projectStanding(city.strings[city.labelRef[c]!]!)));
    return s;
  };
  const order = (x: Candidate, y: Candidate) => x.d - y.d || standing(x.v) - standing(y.v) || x.score - y.score || x.v - y.v;
  candidates.sort(order);
  // Searches for a replacement, at most a few per question (each may split).
  let replaced = 0;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    const which = kindOf(c.v);
    const kind: StartKind | "test" = c.start ? c.start.kind : which === "entered" ? "entry" : "test";
    const list = result[which === "gates" ? "gates" : which === "roots" ? "roots" : which === "tests" ? "tests" : "entered"];
    if (list.length >= PATH_WAYS) continue;
    // The labels of `s` are read here, so the search for a replacement below uses other buffers (more labels).
    const way = c.way ?? wayOf(pg, s, c.st, 0, mask);
    if (!c.way && repeatedNode(way) >= 0) {
      // The shortest walk from this start passes a type twice: its shortest way that passes every type once, forward
      // from the start, takes its place by its length.
      if (replaced >= PATH_WAYS + 1) continue;
      replaced++;
      const simple = simpleWays(pg, [c.v], inSelection, mask, gates.test, { variants: GATE_WAY_VARIANTS, count: false }).ways[0];
      if (simple) {
        const again: Candidate = { ...c, d: simple.hops, score: simple.score, way: simple };
        let at = i + 1;
        while (at < candidates.length && order(candidates[at]!, again) <= 0) at++;
        candidates.splice(at, 0, again);
      }
      continue;
    }
    // A gate whose way runs through another gate adds nothing: that gate is nearer.
    if (list === result.gates && way.stations.slice(1, -1).some((st) => isStartGate(gates, st.node))) continue;
    list.push({ node: c.v, kind, start: c.start, way });
  }
  // The nearest gate lies in a side project: the nearest gate elsewhere, with its way (the labels of `s` are still
  // those of the search above).
  if (result.gates.length > 0 && standing(result.gates[0]!.node) === 2) {
    const listed = result.gates.find((g) => standing(g.node) !== 2);
    if (listed) result.main = listed;
    for (const c of listed ? [] : candidates) {
      if (kindOf(c.v) !== "gates" || standing(c.v) === 2) continue;
      const way = c.way ?? wayOf(pg, s, c.st, 0, mask);
      if (!c.way && repeatedNode(way) >= 0) continue;
      if (way.stations.slice(1, -1).some((st) => isStartGate(gates, st.node) && standing(st.node) !== 2)) continue;
      result.main = { node: c.v, kind: c.start!.kind, start: c.start, way };
      break;
    }
  }
  // The unsure starts, all at once: the backward search splits at the type passed twice most often (both variants
  // as for two types, `simpleWays`), and a start counts once its best walk in a variant passes every type once. A
  // base class with a context that knows it makes every derived class unsure, and one split decides them all. The
  // labels of `s` are not read after this.
  const open: { forbidden: Uint8Array; starts: number[]; twice: number }[] = [];
  const split = (forbidden: Uint8Array | undefined, list: { v: number; twice: number }[]) => {
    const often = new Map<number, number>();
    for (const u of list) often.set(u.twice, (often.get(u.twice) ?? 0) + 1);
    let x = -1;
    for (const [node, k] of often) if (x < 0 || k > often.get(x)! || (k === often.get(x)! && node < x)) x = node;
    for (const bit of [1, 0]) {
      const f = forbidden ? forbidden.slice() : new Uint8Array(2 * pg.n);
      f[2 * x + bit] = 1;
      open.push({ forbidden: f, starts: list.map((u) => u.v), twice: x });
    }
  };
  // Only the count the texts give is decided: the gates, or without a gate the other roots and tests. The others
  // count as reaching (a walk does reach them).
  const gateOnly = result.reached.gates > 0 || unsure.some((u) => kindOf(u.v) === "gates");
  const decide = unsure.filter((u) => (kindOf(u.v) === "gates") === gateOnly);
  for (const u of unsure) if ((kindOf(u.v) === "gates") !== gateOnly) result.reached[kindOf(u.v)]++;
  const counted = new Uint8Array(pg.n);
  if (decide.length > 0) split(undefined, decide);
  let variants = 0;
  while (open.length > 0 && variants < GATE_VARIANTS) {
    const { forbidden, starts } = open.pop()!;
    variants++;
    const left = starts.filter((v) => !counted[v]);
    if (left.length === 0) continue;
    const t = search(pg, b.buildings, { out: false, mask, k: 1, noExpand: gates.test, forbidden });
    const still: { v: number; twice: number }[] = [];
    for (const v of left) {
      const best = bestOf(t, v);
      if (!best) continue;
      const twice = best.twice;
      if (twice >= 0) still.push({ v, twice });
      else {
        counted[v] = 1;
        result.reached[kindOf(v)]++;
      }
    }
    if (still.length > 0) split(forbidden, still);
  }
  // Unsure starts the variants did not decide count as reaching: a walk does reach them (rare).
  if (open.length > 0) {
    const rest = new Set<number>();
    for (const o of open) for (const v of o.starts) if (!counted[v]) rest.add(v);
    for (const v of rest) result.reached[kindOf(v)]++;
  }
  return result;
}

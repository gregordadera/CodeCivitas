/**
 * The lens Path byte for byte. A corpus of questions (ways between two types, districts and cities, from the gates,
 * onward; with every choice of kinds; on sample cities of both shapes, the ColorMixer model, random graphs full of
 * interfaces and cycles, hubs, side projects, top-level statements, traps that split the search until it runs out,
 * layers with very many equally short ways, decoded packages and packages without relations) is hashed whole: every
 * answer with its typed arrays, and every word made of it (summary, facts, reasons, step texts, way texts, station
 * numbers, tours). The hashes must be those in `fixtures/lens-path-fingerprint.json`.
 *
 * A refactoring of the lens leaves them as they are. A change of the lens on purpose changes them: write them anew
 * with `CODECIVITAS_FINGERPRINT=write` (see below) and say in the commit why the answers changed.
 *
 *   CODECIVITAS_FINGERPRINT=write npx vitest run packages/core/test/lens-path-fingerprint.test.ts
 */
import { createHash, type Hash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildCity,
  decodeCity,
  encodeCity,
  factsOf,
  hopsText,
  hubLevelOf,
  isHub,
  NodeKind,
  pathBetween,
  pathFromGates,
  pathOf,
  pathOnward,
  pathSummaryText,
  pathTour,
  sideGateOf,
  sideProjectWord,
  startKindWord,
  stationNumbers,
  stepText,
  wayReasonText,
  wayText,
  withArticle,
  type CityPackage,
  type EdgeKind,
  type KnownEdgeKind,
  type Model,
  type PathResult,
  type PathWay,
  type StartWay,
} from "../src/index.js";
import { generateModel, PRESETS, type ModelShape } from "../../sample/src/generator.js";
import { makeModel, type EdgeSpec, type TypeSpec } from "./model-builder.js";
import { topLevel } from "./solution-shapes.js";

const FIXTURE = new URL("./fixtures/lens-path-fingerprint.json", import.meta.url);
const WRITE = process.env.CODECIVITAS_FINGERPRINT === "write";
const COLOR_MIXER = new URL("../../server/test/fixtures/colormixer/ColorMixer.SelectionLab.model.json", import.meta.url);

// ------------------------------------------------------------------------------------------------------------ hashing

function feed(h: Hash, v: unknown): void {
  if (v === null) return void h.update("null;");
  switch (typeof v) {
    case "undefined":
      return void h.update("undef;");
    case "number":
      return void h.update(Object.is(v, -0) ? "n-0;" : `n${v};`);
    case "string":
      h.update(`s${v.length}:`);
      h.update(v);
      return void h.update(";");
    case "boolean":
      return void h.update(v ? "T;" : "F;");
    case "bigint":
      return void h.update(`b${v};`);
    case "function":
    case "symbol":
      throw new Error(`a ${typeof v} in an answer`);
  }
  if (ArrayBuffer.isView(v)) {
    h.update(`${v.constructor.name}[${(v as unknown as ArrayLike<number>).length}]:`);
    h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    return void h.update(";");
  }
  if (Array.isArray(v)) {
    h.update(`[${v.length}`);
    for (let i = 0; i < v.length; i++) {
      if (!(i in v)) h.update("hole;");
      else feed(h, v[i]);
    }
    return void h.update("]");
  }
  if (v instanceof Map) {
    h.update(`Map${v.size}{`);
    for (const [k, x] of v) {
      feed(h, k);
      feed(h, x);
    }
    return void h.update("}");
  }
  if (v instanceof Set) {
    h.update(`Set${v.size}{`);
    for (const k of v) feed(h, k);
    return void h.update("}");
  }
  const proto = Object.getPrototypeOf(v) as { constructor?: { name: string } } | null;
  if (proto !== Object.prototype && proto !== null) h.update(`<${proto.constructor?.name}>`);
  const keys = Object.keys(v as object);
  h.update(`{${keys.length}`);
  for (const k of keys) {
    h.update(`k${k.length}:${k}`);
    feed(h, (v as Record<string, unknown>)[k]);
  }
  h.update("}");
}

// ------------------------------------------------------------------------------------------------------------ asking

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KIND_CHOICES: (KnownEdgeKind[] | undefined)[] = [undefined, [], ["call"], ["use", "inherit"], ["call", "inject", "event"], ["inherit"], ["call", "use"]];
const optionsAt = (i: number) => {
  const kinds = KIND_CHOICES[i % KIND_CHOICES.length];
  return kinds === undefined ? {} : { kinds };
};

const totals = { questions: 0, ways: 0, back: 0, same: 0, limited: 0, around: 0, veryMany: 0, gates: 0, roots: 0, tests: 0, entered: 0, main: 0, self: 0, wide: 0, dispatch: 0, uncertain: 0, unavailable: 0, longest: 0 };

/** Every word the window, `look` and `show` make of a way. */
function wayWords(city: CityPackage, way: PathWay | null, name: (v: number) => string) {
  if (!way) return null;
  for (const s of way.stations) {
    if (s.step?.kind === "dispatch") totals.dispatch++;
    if (s.step?.uncertain) totals.uncertain++;
  }
  totals.longest = Math.max(totals.longest, way.hops);
  const facts = factsOf(city, way);
  return {
    facts,
    reason: wayReasonText(facts, way.hops),
    text: wayText(way, name),
    steps: way.stations.map((s) => (s.step ? stepText(s.step) : null)),
    numbers: stationNumbers(city.nodeCount, way),
    tour: pathTour(city, way),
    titled: pathTour(city, way, "A title"),
    hops: hopsText(way.hops),
  };
}

function startWords(city: CityPackage, start: StartWay, name: (v: number) => string) {
  const word = startKindWord(start.kind);
  return { word, article: withArticle(word), side: sideGateOf(city, start), way: wayWords(city, start.way, name) };
}

function answer(city: CityPackage, r: PathResult, name: (v: number) => string) {
  totals.questions++;
  const words: Record<string, unknown> = { summary: pathSummaryText(city, r), named: pathSummaryText(city, r, name) };
  if (r.mode === "between") {
    if (!r.available) totals.unavailable++;
    if (r.ways.length > 0) totals.ways++;
    if (r.back) totals.back++;
    if (r.same) totals.same++;
    if (r.limited) totals.limited++;
    if (r.ways.some((w) => w.around !== undefined)) totals.around++;
    if (r.equal >= 1e15) totals.veryMany++;
    words.ways = r.ways.map((w) => wayWords(city, w, name));
    words.back = wayWords(city, r.back, name);
  } else if (r.mode === "gate") {
    if (r.gates.length > 0) totals.gates++;
    if (r.roots.length > 0) totals.roots++;
    if (r.tests.length > 0) totals.tests++;
    if (r.entered.length > 0) totals.entered++;
    if (r.main) totals.main++;
    if (r.self) totals.self++;
    words.lists = [r.gates, r.roots, r.tests, r.entered, r.main ? [r.main] : []].map((list) => list.map((s) => startWords(city, s, name)));
  } else if (r.mode === "onward") {
    if (r.wide) totals.wide++;
    words.direct = r.direct.map((s) => (s.step ? stepText(s.step) : null));
    words.chain = r.chain.stations.length > 0 ? wayWords(city, r.chain, name) : null;
  }
  return { r, words };
}

interface Questions {
  seed: number;
  /** Every pair, every gate question, every onward question over the buildings. */
  all?: boolean;
  pairs?: number;
  gates?: number;
  onward?: number;
  /** Questions with districts and cities as the selection. */
  groups?: number;
  /** Pairs by label, asked first. */
  labelled?: [string, string][];
  /** Gate questions by label, asked first. */
  targets?: string[];
}

/** The answers of a city to a set of questions, as one hash. */
function ask(city: CityPackage, q: Questions): string {
  const h = createHash("sha256");
  const r = random(q.seed);
  const id = (v: number) => city.strings[city.idRef[v]!]!;
  const label = (v: number) => city.strings[city.labelRef[v]!]!;
  const name = (v: number) => `${label(v)} = ${id(v)}`;
  const of = (kind: NodeKind) => Array.from({ length: city.nodeCount }, (_, v) => v).filter((v) => city.kind[v] === kind);
  const buildings = of(NodeKind.Building);
  const groups = [...of(NodeKind.District), ...of(NodeKind.City)];
  const pick = (list: number[]) => list[Math.floor(r() * list.length)]!;
  feed(h, answer(city, pathOf(city, [], null), name));
  feed(h, [hubLevelOf(city), buildings.map((v) => isHub(city, v)), of(NodeKind.City).map((c) => sideProjectWord(label(c)))]);
  const pairs: [number, number][] = (q.labelled ?? []).map(([a, b]) => [buildings.find((v) => label(v) === a)!, buildings.find((v) => label(v) === b)!]);
  if (q.all) for (const a of buildings) for (const b of buildings) if (a !== b) pairs.push([a, b]);
  for (let i = 0; i < (q.pairs ?? 0); i++) pairs.push([pick(buildings), pick(buildings)]);
  for (let i = 0; i < (q.groups ?? 0); i++) pairs.push(i % 2 ? [pick(groups), pick(buildings)] : [pick(buildings), pick(groups)]);
  pairs.forEach(([a, b], i) => feed(h, answer(city, i % 11 === 5 ? pathOf(city, [id(a), id(b)], i % 2 ? "between" : null, optionsAt(i)) : pathBetween(city, id(a), id(b), optionsAt(i)), name)));
  const first = buildings[0]!;
  const last = buildings[buildings.length - 1]!;
  feed(h, answer(city, pathBetween(city, id(first), null), name));
  feed(h, answer(city, pathBetween(city, "t:nothing", id(first)), name));
  feed(h, answer(city, pathBetween(city, id(first), "t:nothing"), name));
  feed(h, answer(city, pathBetween(city, id(first), id(last), {}, null), name));
  const singles: number[] = (q.targets ?? []).map((t) => buildings.find((v) => label(v) === t)!);
  if (q.all) singles.push(...buildings);
  for (let i = 0; i < (q.gates ?? 0); i++) singles.push(pick(buildings));
  for (let i = 0; i < (q.groups ?? 0); i++) singles.push(pick(groups));
  singles.forEach((v, i) => feed(h, answer(city, i % 7 === 3 ? pathOf(city, [id(v)], i % 2 ? "gate" : undefined, optionsAt(i)) : pathFromGates(city, id(v), optionsAt(i)), name)));
  feed(h, answer(city, pathFromGates(city, "t:nothing"), name));
  feed(h, answer(city, pathFromGates(city, id(first), {}, null), name));
  const onward: number[] = q.all ? [...buildings] : [];
  for (let i = 0; i < (q.onward ?? 0); i++) onward.push(pick(buildings));
  for (let i = 0; i < (q.groups ?? 0); i++) onward.push(pick(groups));
  onward.forEach((v, i) => feed(h, answer(city, i % 5 === 2 ? pathOf(city, [id(v)], "onward", optionsAt(i)) : pathOnward(city, id(v), optionsAt(i)), name)));
  feed(h, answer(city, pathOnward(city, "t:nothing"), name));
  feed(h, answer(city, pathOnward(city, id(first), {}, null), name));
  return h.digest("hex");
}

// ------------------------------------------------------------------------------------------------------------ inputs

const app = (name: string, more: Partial<TypeSpec> = {}): TypeSpec => ({ project: "App", ns: "App", name, ...more });
const ref = (name: string) => `App|App.${name}`;
const role = (m: Model, name: string, value: string) => (m.types.find((t) => t.name === name)!.role = { value, source: "fact" });

/** Random graphs full of interfaces and cycles, with gates by role and by name, tests, generated types, side projects. */
function randomModel(seed: number): Model {
  const r = random(seed);
  const n = 7 + Math.floor(r() * 7);
  const SUFFIX = ["", "", "", "Controller", "Handler", "Service", "Job", "Page", ""];
  const types: TypeSpec[] = [];
  const roles: [string, string][] = [];
  for (let i = 0; i < n; i++) {
    const project = r() < 0.12 ? "App.Tests" : r() < 0.1 ? "App.Probes" : r() < 0.15 ? "App.Web" : "App";
    const name = `${r() < 0.3 ? "I" : ""}T${i}${SUFFIX[Math.floor(r() * SUFFIX.length)]}`;
    types.push({ project, ns: project, name, generated: r() < 0.08 });
    if (r() < 0.1) roles.push([name, r() < 0.5 ? "EntryPoint" : "Controller"]);
  }
  const refOf = (t: TypeSpec) => `${t.project}|${t.ns}.${t.name}`;
  const pick = () => types[Math.floor(r() * n)]!;
  const edges: EdgeSpec[] = [];
  for (let m = 0; m < 2 + Math.floor(r() * 2); m++) {
    const [i, x] = [pick(), pick()];
    if (i === x) continue;
    edges.push([refOf(i), refOf(x), r() < 0.5 ? "use" : "call", 1, false], [refOf(x), refOf(i), r() < 0.5 ? "use" : "call", 1, false]);
    for (let s = 0; s < 3; s++) {
      const d = pick();
      if (d !== i) edges.push([refOf(d), refOf(i), "inherit", 1, r() < 0.1]);
    }
  }
  const KINDS: EdgeKind[] = ["call", "use", "inherit", "inject", "event"];
  for (let e = 0; e < Math.floor(n * 1.6); e++) {
    const a = pick();
    const b = pick();
    if (a !== b) edges.push([refOf(a), refOf(b), KINDS[Math.floor(r() * KINDS.length)]!, 1 + Math.floor(r() * 4), r() < 0.15]);
  }
  const projects = [{ name: "App" }, { name: "App.Tests", isTest: true }, { name: "App.Probes" }, { name: "App.Web" }];
  const m = makeModel(projects.filter((p) => p.name === "App" || types.some((t) => t.project === p.name)), types, edges);
  for (const [name, value] of roles) role(m, name, value);
  if (r() < 0.4) {
    // An analysis of use: roots of several kinds, and sometimes an entry point no type carries.
    const roots = { entryPoint: 0, declared: 0, publicApi: 0 };
    for (const t of m.types) {
      const x = r();
      if (x < 0.1) (t.usage = { state: "root", root: "declared" }), roots.declared++;
      else if (x < 0.18) (t.usage = { state: "root", root: "publicApi" }), roots.publicApi++;
      else if (x < 0.22) (t.usage = { state: "root", root: "entryPoint" }), roots.entryPoint++;
      else if (x < 0.3) t.usage = { state: "unused", confidence: "likely", depth: 0 };
    }
    if (r() < 0.6) roots.entryPoint++;
    m.analyses = { usage: { version: 1, roots, notJudged: [] } };
  }
  return m;
}

/** A hub used by many and using many, with ways round it. */
function hubModel(seed: number): Model {
  const r = random(seed);
  const users = 30 + Math.floor(r() * 15);
  const targets = 10 + Math.floor(r() * 5);
  const names = ["Hub", "Start", ...Array.from({ length: users }, (_, i) => `U${i}`), ...Array.from({ length: targets }, (_, i) => `T${i}`), ...Array.from({ length: 6 }, (_, i) => `X${i}`)];
  const edges: EdgeSpec[] = [];
  for (let i = 0; i < users; i++) edges.push([ref(`U${i}`), ref("Hub"), "call"]);
  for (let i = 0; i < targets; i++) edges.push([ref("Hub"), ref(`T${i}`), r() < 0.5 ? "call" : "use"]);
  for (let i = 0; i < 12; i++) edges.push([ref(`U${Math.floor(r() * users)}`), ref(`X${Math.floor(r() * 6)}`), "call"]);
  for (let i = 0; i < 10; i++) edges.push([ref(`X${Math.floor(r() * 6)}`), ref(`T${Math.floor(r() * targets)}`), "call"]);
  for (let i = 0; i < 4; i++) edges.push([ref(`X${Math.floor(r() * 6)}`), ref(`X${Math.floor(r() * 6)}`), "use"]);
  edges.push([ref("Start"), ref("U0"), "call"], [ref("Start"), ref("X0"), "use"]);
  const m = makeModel([{ name: "App" }], names.map((n) => app(n)), edges.filter(([a, b]) => a !== b));
  role(m, "Start", "EntryPoint");
  return m;
}

/** A chain longer than a tour holds, with a name a code mark cannot hold. */
function chainModel(length: number): Model {
  const names = Array.from({ length }, (_, i) => (i === 3 ? "N`3" : `N${i}`));
  return makeModel([{ name: "App" }], names.map((n) => app(n)), names.slice(1).map((n, i): EdgeSpec => [ref(names[i]!), ref(n), i % 4 === 1 ? "use" : "call", i % 3 === 0 ? 2 : 1, i % 7 === 6]));
}

/** A probe and a tool beside the application, the probe one or two steps from the target. */
function sideModel(probeSteps: 1 | 2): Model {
  const m = makeModel(
    [{ name: "Shop.Core" }, { name: "Shop.UI" }, { name: "Shop.Probes.Local" }, { name: "Shop.Tools" }],
    [
      { project: "Shop.Core", ns: "Shop.Core", name: "Target" },
      { project: "Shop.Core", ns: "Shop.Core", name: "Service" },
      { project: "Shop.UI", ns: "Shop.UI", name: "App" },
      { project: "Shop.Probes.Local", ns: "Shop.Probes.Local", name: "Program" },
      { project: "Shop.Probes.Local", ns: "Shop.Probes.Local", name: "Step" },
      { project: "Shop.Tools", ns: "Shop.Tools", name: "Tool" },
    ],
    [
      ["Shop.UI|Shop.UI.App", "Shop.Core|Shop.Core.Service", "call"],
      ["Shop.Core|Shop.Core.Service", "Shop.Core|Shop.Core.Target", "call"],
      ["Shop.Tools|Shop.Tools.Tool", "Shop.Probes.Local|Shop.Probes.Local.Program", "call"],
      ...(probeSteps === 1
        ? ([["Shop.Probes.Local|Shop.Probes.Local.Program", "Shop.Core|Shop.Core.Target", "call"]] as EdgeSpec[])
        : ([
            ["Shop.Probes.Local|Shop.Probes.Local.Program", "Shop.Probes.Local|Shop.Probes.Local.Step", "call"],
            ["Shop.Probes.Local|Shop.Probes.Local.Step", "Shop.Core|Shop.Core.Target", "call"],
          ] as EdgeSpec[])),
    ],
  );
  for (const name of ["App", "Program", "Tool"]) role(m, name, "EntryPoint");
  return m;
}

/** Controllers on a base that knows its context, and far controllers whose walks pass an interface twice. */
function unsureModel(far: number): Model {
  const pages = Array.from({ length: 10 }, (_, i) => `Page${i}Controller`);
  const fars = Array.from({ length: far }, (_, i) => `Far${i}Controller`);
  const names = ["AppBase", "AppContext", "OnlyService", "IStep", "Context", "Target", "NearController", ...pages, ...fars, ...Array.from({ length: 5 }, (_, i) => `N${i + 1}`), ...fars.flatMap((f) => Array.from({ length: 11 }, (_, i) => `${f}X${i + 1}`))];
  const chain = (from: string, prefix: string, n: number): EdgeSpec[] => Array.from({ length: n }, (_, i) => [ref(i === 0 ? from : `${prefix}${i}`), ref(i === n - 1 ? "Target" : `${prefix}${i + 1}`), "call"]);
  const edges: EdgeSpec[] = [[ref("AppBase"), ref("AppContext")], [ref("AppContext"), ref("AppBase")], ...pages.map((p): EdgeSpec => [ref(p), ref("AppBase"), "inherit"]), [ref("Page0Controller"), ref("OnlyService"), "call"], [ref("IStep"), ref("Context"), "use"], [ref("Context"), ref("IStep"), "use"], [ref("Target"), ref("IStep"), "inherit"], ...chain("NearController", "N", 6)];
  for (const f of fars) edges.push([ref(f), ref("IStep"), "inherit"], ...chain(f, `${f}X`, 12));
  return makeModel([{ name: "App" }], names.map((n) => app(n)), edges);
}

/**
 * Far controllers whose walks pass an interface twice and no near one. The nearest (its walk one step shorter) has no
 * other way, so a gate question needs four replacements to list three gates.
 */
function farGatesModel(): Model {
  const fars = Array.from({ length: 5 }, (_, i) => `Far${i}Controller`);
  const names = ["IStep", "IBase", "Context", "Target", ...fars, ...fars.slice(1).flatMap((f) => Array.from({ length: 11 }, (_, i) => `${f}X${i + 1}`))];
  const edges: EdgeSpec[] = [[ref("IStep"), ref("Context"), "use"], [ref("Context"), ref("IStep"), "use"], [ref("Target"), ref("IStep"), "inherit"], [ref("IBase"), ref("IStep"), "inherit"]];
  fars.forEach((f, k) => {
    edges.push([ref(f), ref(k === 0 ? "IStep" : "IBase"), "inherit"]);
    if (k > 0) for (let i = 0; i < 12; i++) edges.push([ref(i === 0 ? f : `${f}X${i}`), ref(i === 11 ? "Target" : `${f}X${i + 1}`), "call"]);
  });
  return makeModel([{ name: "App" }], names.map((n) => app(n)), edges);
}

/** Two cheap ways and a walk that passes an interface twice fill the labels; a third, dearer way lies behind them. */
function behindTrapModel(): Model {
  const names = ["S", "T", "I", "C", "Q1", "Q2", "Q3", "P1", "P2", "P3", "Z1", "Z2", "Z3"];
  const edges: EdgeSpec[] = [[ref("S"), ref("I"), "inherit"], [ref("I"), ref("C"), "call"], [ref("C"), ref("I"), "call"], [ref("T"), ref("I"), "inherit"]];
  for (const [p, last] of [["Q", "call"], ["P", "use"], ["Z", "use"]] as const) {
    const chain = ["S", `${p}1`, `${p}2`, `${p}3`, "T"];
    for (let i = 1; i < chain.length; i++) edges.push([ref(chain[i - 1]!), ref(chain[i]!), p === "Z" || i === chain.length - 1 ? last : "call"]);
  }
  return makeModel([{ name: "App" }], names.map((n) => app(n)), edges);
}

/** Traps in series: each stage splits the search into two variants that both lead on, so the variants run out. */
function trapsModel(stages: number): Model {
  const names: string[] = Array.from({ length: stages + 1 }, (_, i) => `S${i}`);
  const edges: EdgeSpec[] = [];
  for (let i = 0; i < stages; i++) {
    names.push(`I${i}`, `C${i}`, `D${i}`, `E${i}`);
    edges.push([ref(`S${i}`), ref(`I${i}`), "inherit"], [ref(`I${i}`), ref(`C${i}`), "call"], [ref(`C${i}`), ref(`I${i}`), "call"], [ref(`S${i + 1}`), ref(`I${i}`), "inherit"]);
    edges.push([ref(`S${i}`), ref(`D${i}`), "use"], [ref(`D${i}`), ref(`C${i}`), "call"], [ref(`C${i}`), ref(`E${i}`), "use"], [ref(`E${i}`), ref(`S${i + 1}`), "use"]);
  }
  return makeModel([{ name: "App" }], names.map((n) => app(n)), edges);
}

/** Complete layers between S and T: very many equally short ways. */
function latticeModel(layers: number, width: number): Model {
  const names = ["S", "T"];
  const edges: EdgeSpec[] = [];
  for (let l = 0; l < layers; l++) for (let i = 0; i < width; i++) names.push(`L${l}x${i}`);
  for (let i = 0; i < width; i++) edges.push([ref("S"), ref(`L0x${i}`), "call"], [ref(`L${layers - 1}x${i}`), ref("T"), i % 2 ? "use" : "call"]);
  for (let l = 1; l < layers; l++) for (let i = 0; i < width; i++) for (let j = 0; j < width; j++) edges.push([ref(`L${l - 1}x${i}`), ref(`L${l}x${j}`), (i + j) % 3 ? "call" : "use"]);
  const m = makeModel([{ name: "App" }], names.map((n) => app(n)), edges);
  role(m, "S", "Controller");
  return m;
}

const sample = (preset: keyof typeof PRESETS, shape: ModelShape, seed: number, more: { special?: boolean; usage?: boolean } = {}): Model =>
  generateModel({ ...PRESETS[preset], shape, seed, ...more });
const cityOf = (m: Model) => buildCity(m).city;

const CASES: [string, () => string][] = [];
for (const shape of ["layered", "tangled"] as const) {
  CASES.push([`tiny ${shape}`, () => ask(cityOf(sample("tiny", shape, 1)), { seed: 1, all: true, groups: 30 })]);
  CASES.push([`tiny ${shape} with special places`, () => ask(cityOf(sample("tiny", shape, 3, { special: true })), { seed: 3, all: true })]);
  CASES.push([`S ${shape}`, () => ask(cityOf(sample("S", shape, 1)), { seed: 7, pairs: 80, gates: 50, onward: 25, groups: 20 })]);
  CASES.push([
    `tiny ${shape} decoded and without relations`,
    () => {
      const c = cityOf(sample("tiny", shape, 2));
      return ask(decodeCity(encodeCity(c)), { seed: 5, pairs: 200, gates: 40, onward: 20 }) + ask(decodeCity(encodeCity({ ...c, relations: undefined })), { seed: 6, pairs: 20, gates: 20, onward: 5 });
    },
  ]);
}
CASES.push(["S layered without the analysis of use", () => ask(cityOf(sample("S", "layered", 4, { special: true, usage: false })), { seed: 8, pairs: 40, gates: 40, onward: 20, groups: 10 })]);
CASES.push(["ColorMixer", () => ask(cityOf(JSON.parse(readFileSync(COLOR_MIXER, "utf8")) as Model), { seed: 11, all: true, groups: 30 })]);
CASES.push(["random graphs", () => Array.from({ length: 60 }, (_, g) => ask(cityOf(randomModel(5000 + g)), { seed: g, all: true, groups: 4 })).join()]);
CASES.push(["hubs", () => Array.from({ length: 3 }, (_, g) => ask(cityOf(hubModel(70 + g)), { seed: g, all: g === 0, pairs: 300, gates: 40, onward: 20 })).join()]);
CASES.push(["a chain longer than a tour", () => ask(cityOf(chainModel(36)), { seed: 1, all: true })]);
CASES.push(["side projects", () => ask(cityOf(sideModel(1)), { seed: 1, all: true }) + ask(cityOf(sideModel(2)), { seed: 1, all: true })]);
CASES.push(["side projects named with underscores", () => ask(cityOf(JSON.parse(JSON.stringify(sideModel(1)).replaceAll("Shop.Probes.Local", "Shop_Probes_Local").replaceAll("Shop.Tools", "Shop_Tools")) as Model), { seed: 2, all: true })]);
CASES.push(["gates behind four replacements", () => ask(cityOf(farGatesModel()), { seed: 1, targets: ["Target"], all: true })]);
CASES.push(["a third way behind a walk that passes a type twice", () => ask(cityOf(behindTrapModel()), { seed: 1, labelled: [["S", "T"]], all: true })]);
CASES.push(["top-level statements", () => ask(cityOf(topLevel()), { seed: 1, all: true, groups: 6 })]);
CASES.push(["gates decided by a split", () => ask(cityOf(unsureModel(5)), { seed: 1, pairs: 100, all: false, gates: 60, onward: 10 }) + ask(cityOf(unsureModel(0)), { seed: 1, all: true })]);
CASES.push(["traps until the variants run out", () => [3, 8].map((k) => ask(cityOf(trapsModel(k)), { seed: k, labelled: [["S0", `S${k}`], ["S1", `S${k}`]], all: true })).join()]);
CASES.push([
  "very many equally short ways",
  () =>
    ask(cityOf(latticeModel(4, 15)), { seed: 2, labelled: [["S", "T"], ["L0x3", "T"]], pairs: 40, gates: 20, onward: 10 }) +
    ask(cityOf(latticeModel(16, 10)), { seed: 3, labelled: [["S", "T"], ["S", "L3x4"], ["L1x1", "T"]], pairs: 20, gates: 10, onward: 5 }),
]);
CASES.push([
  "a package without fan-in",
  () => {
    const c = cityOf(sample("tiny", "layered", 4));
    return ask({ ...c, fanIn: undefined } as CityPackage, { seed: 4, all: true });
  },
]);

// ------------------------------------------------------------------------------------------------------------ tests

const expected = WRITE ? {} : (JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, string>);
const written: Record<string, string> = {};
afterAll(() => {
  if (WRITE) writeFileSync(FIXTURE, JSON.stringify(written, null, 2) + "\n");
});

describe("the lens Path byte for byte", () => {
  it("knows every case of the corpus, and no other", () => {
    if (WRITE) return;
    expect(Object.keys(expected).sort()).toEqual(CASES.map(([name]) => name).sort());
  });

  it.each(CASES)("%s", (name, run) => {
    const hash = createHash("sha256").update(run()).digest("hex");
    written[name] = hash;
    if (!WRITE) expect(hash).toBe(expected[name]);
  }, 120_000);

  it("gives the same bytes for the same questions, case after case", () => {
    const [name, run] = CASES.find(([n]) => n === "ColorMixer")!;
    expect(createHash("sha256").update(run()).digest("hex")).toBe(WRITE ? written[name] : expected[name]);
  });

  it("is a large corpus: ways of every kind, the way back, hubs, limits, gates, roots, tests and the application", () => {
    // Read from the cases above, which run first; with a filter that leaves them out there is nothing to count.
    if (Object.keys(written).length < CASES.length) return;
    expect(totals.questions).toBeGreaterThan(20_000);
    expect(totals.ways).toBeGreaterThan(3_000);
    expect(totals.longest).toBeGreaterThan(30);
    for (const key of ["back", "same", "limited", "around", "veryMany", "gates", "roots", "tests", "entered", "main", "self", "wide", "dispatch", "uncertain", "unavailable"] as const) expect(totals[key], key).toBeGreaterThan(0);
  });
});

/**
 * The layout byte for byte. A corpus of layouts (fresh ones of both model shapes, a city on its own plan, chains of
 * changes each laid out on the plan of the step before as the server stores it, zoning that comes and changes, the
 * site stage, plans that do not fit, the landscape where layouts rarely take it) is hashed whole: city package, plan,
 * plan as stored (JSON) and report, with every key in its order, every typed array with its type and bytes, holes, -0
 * and NaN. The hashes must be those in `fixtures/layout-fingerprint.json`.
 *
 * A refactoring of the layout leaves them as they are. A change of the layout on purpose changes them: write them anew
 * with `CODECIVITAS_FINGERPRINT=write` (see below) and say in the commit why the city changed.
 *
 *   CODECIVITAS_FINGERPRINT=write npx vitest run packages/core/test/layout-fingerprint.test.ts
 */
import { createHash, type Hash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import {
  formOfKey,
  LAYOUT,
  layoutModel,
  layoutSite,
  MODEL_SCHEMA,
  NodeKind,
  projectId,
  typeId,
  ZONING_FORM_KEYS,
  type CityPackage,
  type CityPlan,
  type LayoutReport,
  type LayoutZoning,
  type Model,
  type Project,
  type TypeNode,
  type ZonedType,
  type ZoneRing,
} from "../src/index.js";
import { generateModel, PRESETS, type ModelShape } from "../../sample/src/generator.js";

const FIXTURE = new URL("./fixtures/layout-fingerprint.json", import.meta.url);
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
      throw new Error(`a ${typeof v} in the layout`);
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

interface Laid {
  city: CityPackage;
  plan?: CityPlan;
  report?: LayoutReport;
}

/** One hash over every layout of a case. */
function hashOf(layouts: readonly Laid[]): string {
  const h = createHash("sha256");
  for (const { city, plan, report } of layouts) {
    feed(h, city);
    if (plan) {
      feed(h, plan);
      h.update(JSON.stringify(plan));
    }
    if (report) feed(h, report);
  }
  return h.digest("hex");
}

// ------------------------------------------------------------------------------------------------------------ inputs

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
const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

/** The plan as the server stores and reads it. */
const stored = (plan: CityPlan): CityPlan => JSON.parse(JSON.stringify(plan)) as CityPlan;

const idsOf = (city: CityPackage, kind: NodeKind): string[] => {
  const ids: string[] = [];
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === kind) ids.push(city.strings[city.idRef[i]!]!);
  return ids;
};

/** Rings for about a third of the districts, places and forms for some buildings. */
function someZoning(city: CityPackage, seed: number, ringForm?: LayoutZoning["ringForm"]): LayoutZoning {
  const r = random(seed);
  const districts = new Map<string, ZoneRing>();
  for (const id of idsOf(city, NodeKind.District)) if (r() < 0.35) districts.set(id, pick(r, ["core", "middle", "edge"] as const));
  const types = new Map<string, ZonedType>();
  for (const id of idsOf(city, NodeKind.Building)) {
    const x = r();
    if (x < 0.06) types.set(id, { place: "square" });
    else if (x < 0.12) types.set(id, { place: "edge" });
    else if (x < 0.16) types.set(id, { user: formOfKey(pick(r, ZONING_FORM_KEYS))! });
    else if (x < 0.18) types.set(id, { agent: formOfKey(pick(r, ZONING_FORM_KEYS))!, place: "normal" });
  }
  return ringForm ? { types, districts, ringForm } : { types, districts };
}

/** Changes of a model, each on a copy the step before made; `fresh` names the new types. */
class Changes {
  private fresh = 0;
  constructor(private readonly r: () => number) {}

  private top(m: Model): TypeNode[] {
    return m.types.filter((t) => t.outer === null);
  }

  private namespaces(m: Model): { project: string; ns: string; types: TypeNode[] }[] {
    const map = new Map<string, { project: string; ns: string; types: TypeNode[] }>();
    for (const t of m.types) {
      const key = `${t.project}|${t.ns}`;
      if (!map.has(key)) map.set(key, { project: t.project, ns: t.ns, types: [] });
      map.get(key)!.types.push(t);
    }
    return [...map.values()].sort((a, b) => (a.project + a.ns < b.project + b.ns ? -1 : 1));
  }

  private add(m: Model, ns: string, project: string, members = 1 + (this.fresh % 13) * 3): TypeNode {
    const k = this.fresh++;
    const name = `Added${k}`;
    const t: TypeNode = {
      id: `t:${project.replace(/^p:/, "")}|${ns}.${name}`,
      project,
      ns,
      name,
      qualifiedName: `${ns}.${name}`,
      kind: "class",
      access: "public",
      outer: null,
      generated: false,
      files: [{ path: `src/Added/${name}.cs`, start: 1, end: 40 }],
      metrics: { loc: 10 + (k % 7) * 30, members },
    };
    m.types.push(t);
    return t;
  }

  private remove(m: Model, ids: Set<string>): void {
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of m.types) {
        if (t.outer === null || !ids.has(t.outer) || ids.has(t.id)) continue;
        ids.add(t.id);
        grew = true;
      }
    }
    m.types = m.types.filter((t) => !ids.has(t.id));
    m.edges = m.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to));
    if (m.members) {
      const gone = new Set(m.members.filter((x) => ids.has(x.type)).map((x) => x.id));
      m.members = m.members.filter((x) => !ids.has(x.type));
      if (m.memberEdges) m.memberEdges = m.memberEdges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    }
  }

  /** Every kind of change, in this order. */
  readonly all: ((m: Model) => void)[] = [
    (m) => {
      const n = pick(this.r, this.namespaces(m));
      this.add(m, n.ns, n.project);
    },
    (m) => this.remove(m, new Set([pick(this.r, this.top(m)).id, pick(this.r, this.top(m)).id, pick(this.r, this.top(m)).id])),
    (m) => {
      // A few classes of one district grow by several footprints.
      for (const t of pick(this.r, this.namespaces(m)).types.slice(0, 6)) t.metrics.members = t.metrics.members * 8 + 40;
    },
    (m) => {
      for (let i = 0; i < 8; i++) pick(this.r, m.types).metrics.members = 1;
    },
    (m) => {
      const n = pick(this.r, this.namespaces(m));
      const ns = `${n.ns}.Fresh${this.fresh++}`;
      for (let i = 0; i < 25; i++) this.add(m, ns, n.project);
    },
    (m) => {
      // A district that fills up.
      const n = pick(this.r, this.namespaces(m));
      for (let i = 0; i < Math.min(300, 20 + m.types.length / 10); i++) this.add(m, n.ns, n.project, i % 9 === 0 ? 120 : undefined);
    },
    (m) => {
      // A class as large as the largest beside another one.
      const largest = this.top(m).reduce((a, b) => (b.metrics.members > a.metrics.members ? b : a));
      const t = pick(this.r, this.top(m));
      this.add(m, t.ns, t.project, largest.metrics.members);
    },
    (m) => {
      // Three classes go, three of their sizes come.
      const gone = [pick(this.r, this.top(m)), pick(this.r, this.top(m)), pick(this.r, this.top(m))];
      this.remove(m, new Set(gone.map((t) => t.id)));
      for (const t of gone) this.add(m, t.ns, t.project, t.metrics.members);
    },
    (m) => {
      const like = pick(this.r, m.projects);
      const k = this.fresh++;
      const id = `p:Added.Project${k}`;
      m.projects.push({ id, name: `Added.Project${k}`, path: `src/Added${k}/Added${k}.csproj`, folder: like.folder, isTest: false, analyzed: true });
      const all = this.top(m);
      for (let s = 0; s < 3; s++) {
        for (let i = 0; i < 15; i++) {
          const t = this.add(m, `Added.Project${k}.Part${s}`, id);
          if (i % 3 === 0) m.edges.push({ from: t.id, to: pick(this.r, all).id, kind: "call", count: 1 + (i % 5) });
        }
      }
    },
    (m) => {
      // A project in a solution folder of its own, tied both ways.
      const k = this.fresh++;
      const id = `p:Remote.Project${k}`;
      m.projects.push({ id, name: `Remote.Project${k}`, path: `remote/R${k}.csproj`, folder: `remote/Far${k % 2}`, isTest: k % 2 === 1, analyzed: true });
      const all = this.top(m);
      for (let i = 0; i < 30; i++) {
        const t = this.add(m, `Remote.Project${k}.Core`, id);
        m.edges.push({ from: t.id, to: pick(this.r, all).id, kind: "inherit", count: 3 });
        m.edges.push({ from: pick(this.r, all).id, to: t.id, kind: "call", count: 2 });
      }
    },
    (m) => {
      if (m.projects.length < 3) return;
      const p = pick(this.r, m.projects);
      m.projects = m.projects.filter((x) => x !== p);
      this.remove(m, new Set(m.types.filter((t) => t.project === p.id).map((t) => t.id)));
    },
    (m) => {
      const all = this.top(m);
      for (let i = 0; i < 40; i++) m.edges.push({ from: pick(this.r, all).id, to: pick(this.r, all).id, kind: pick(this.r, ["call", "inherit", "inject", "use"]), count: 1 + Math.floor(this.r() * 30) });
    },
    (m) => {
      for (let i = 0; i < 4; i++) {
        const t = pick(this.r, this.top(m));
        const old = t.id;
        t.id = `${old}Renamed`;
        t.name += "Renamed";
        t.qualifiedName += "Renamed";
        for (const e of m.edges) {
          if (e.from === old) e.from = t.id;
          if (e.to === old) e.to = t.id;
        }
        for (const x of m.types) if (x.outer === old) x.outer = t.id;
        if (m.members) for (const x of m.members) if (x.type === old) x.type = t.id;
      }
    },
    (m) => {
      // Back doors between projects (footbridges).
      for (let i = 0; i < 3; i++) {
        const a = pick(this.r, m.projects);
        const b = pick(this.r, m.projects);
        b.friends = [...(b.friends ?? []), a.name];
      }
    },
    (m) => {
      pick(this.r, this.top(m)).metrics.members = 900;
      pick(this.r, this.top(m)).metrics.loc = 40_000;
    },
    (m) => {
      for (let i = 0; i < 5; i++) {
        const n = pick(this.r, this.namespaces(m));
        this.add(m, n.ns, n.project);
      }
    },
    (m) => {
      for (let i = 0; i < 12; i++) pick(this.r, m.types).metrics.members += 25;
    },
    (m) => {
      const k = this.fresh++;
      m.projects.push({ id: `p:Legacy${k}`, name: `Legacy${k}`, path: `legacy/L${k}.vbproj`, folder: null, isTest: false, analyzed: false });
    },
    (m) => this.remove(m, new Set(pick(this.r, this.namespaces(m)).types.map((t) => t.id))),
    (m) => {
      for (let i = 0; i < 10; i++) {
        const t = pick(this.r, m.types);
        t.generated = true;
        t.metrics.loc = 5000;
      }
    },
  ];
}

/**
 * A model laid out fresh, on its own plan, then changed step by step, each step on the stored plan of the one before;
 * zoning comes at `zoningAt`, changes two steps later and turns to bands two steps after that.
 */
function chain(model: Model, seed: number, zoningAt: number): Laid[] {
  const r = random(seed);
  const changes = new Changes(r);
  let m = structuredClone(model);
  let previous = layoutModel(m);
  const out: Laid[] = [previous, layoutModel(m, { plan: stored(previous.plan) })];
  let zoning: LayoutZoning | null = null;
  for (let step = 0; step < changes.all.length; step++) {
    m = structuredClone(m);
    changes.all[(step + seed) % changes.all.length]!(m);
    if (step === zoningAt) zoning = someZoning(previous.city, seed + step);
    if (step === zoningAt + 2) zoning = someZoning(previous.city, seed + step, "around");
    if (step === zoningAt + 4) zoning = someZoning(previous.city, seed + step, "bands");
    const next = layoutModel(m, zoning ? { plan: stored(previous.plan), zoning } : { plan: stored(previous.plan) });
    out.push(next);
    if (step % 4 === 0) out.push(layoutModel(m, zoning ? { zoning } : {}));
    previous = next;
  }
  return out;
}

const sample = (preset: keyof typeof PRESETS, shape: ModelShape, seed: number, more: { types?: number; members?: boolean } = {}): Model =>
  generateModel({ ...PRESETS[preset], shape, seed, ...more });

const colorMixer = (): Model => JSON.parse(readFileSync(COLOR_MIXER, "utf8")) as Model;

const CASES: [string, () => Laid[]][] = [];
for (const shape of ["layered", "tangled"] as const) {
  CASES.push([`tiny ${shape}`, () => [layoutModel(sample("tiny", shape, 1)), layoutModel(sample("tiny", shape, 2), { generatedHeights: true })]]);
  CASES.push([`S ${shape}`, () => [layoutModel(sample("S", shape, 1))]]);
  CASES.push([
    `S ${shape} with zoning`,
    () => {
      const m = sample("S", shape, 2);
      const first = layoutModel(m);
      return [layoutModel(m, { zoning: someZoning(first.city, 7) }), layoutModel(m, { zoning: someZoning(first.city, 8, "bands") })];
    },
  ]);
  CASES.push([
    `site ${shape}`,
    () => {
      const m = sample("S", shape, 1);
      return [{ city: layoutSite({ source: m.source, projects: m.projects }) }, { city: layoutSite({ source: m.source, projects: m.projects }, { plan: stored(layoutModel(m).plan) }) }];
    },
  ]);
  for (const seed of [1, 2]) CASES.push([`600 types ${shape} seed ${seed}, changed step by step`, () => chain(sample("tiny", shape, seed, { types: 600, members: true }), seed + 50, 7)]);
}
// Districts of hundreds of buildings: full fields make room, grow north and east.
CASES.push(["S layered, changed step by step", () => chain(sample("S", "layered", 1), 11, 3)]);
CASES.push([
  "ColorMixer",
  () => {
    const m = colorMixer();
    const first = layoutModel(m);
    const districts = new Map(idsOf(first.city, NodeKind.District).map((id, k) => [id, (["core", "middle", "edge"] as const)[k % 3]!]));
    return [first, layoutModel(m, { plan: stored(first.plan), zoning: { districts } }), layoutModel(m, { zoning: { districts, ringForm: "bands" } }), ...chain(m, 41, 1)];
  },
]);
CASES.push([
  "plans that do not fit",
  () => {
    const m = sample("tiny", "tangled", 1);
    const plan = stored(layoutModel(m).plan);
    const r = random(5);
    for (let i = 0; i < plan.rects.length; i += 7) plan.rects[i] = pick(r, [-3, 1.5, 1e9, plan.rects[i]! + 1]);
    for (let i = 1; i < plan.fields.length; i += 11) plan.fields[i] = -1;
    if (plan.margins) for (let i = 1; i < plan.margins.length; i += 2) plan.margins[i] = 999;
    const foreign = stored(layoutModel(sample("tiny", "layered", 2)).plan);
    return [layoutModel(m, { plan }), layoutModel(sample("S", "layered", 1), { plan: foreign })];
  },
]);
CASES.push([
  "empty",
  () => [
    layoutModel({ schema: MODEL_SCHEMA, source: { provider: "test", solution: "Empty.sln" }, projects: [{ id: "p:A", name: "A", path: "A.csproj", folder: null, isTest: false, analyzed: false }], types: [], edges: [] }),
    layoutModel({ schema: MODEL_SCHEMA, source: { provider: "test", solution: "None.sln", revision: "abc" }, projects: [], types: [], edges: [] }),
  ],
]);

// The landscape where the cases above rarely take it: a way searched again without the weight of the grid (M tangled),
// a kept way that comes too close to its side and a wider shore in the south (S layered seed 2), a way kept for two
// sides that only ask for one at their turn (S tangled seed 2), and the wider shore on the inner border of the land in
// the west and the east, with the ways at the foot of the mountains (rims).
CASES.push(["M tangled", () => [layoutModel(sample("M", "tangled", 1))]]);
for (const shape of ["layered", "tangled"] as const) CASES.push([`S ${shape} seed 2, changed step by step`, () => chain(sample("S", shape, 2), 12, 3)]);

/**
 * App in the north depends on libs in the south most of all, past region src (six regions) between them. Laid out
 * in three bands, as a land laid out before, its ways run at the foot of the mountains in the west and the east, so
 * the land gets a rim on both sides.
 */
function rimModel(): Model {
  const src = ["A", "B", "C", "D", "E", "F"];
  const folders: [string, string | null][] = [["App", null], ...src.map((n): [string, string] => [n, `src/${n}`]), ["L1", "libs"], ["L2", "libs"]];
  const projects: Project[] = folders.map(([name, folder]) => ({ id: projectId(name), name, path: `${name}/${name}.csproj`, folder, isTest: false, analyzed: true }));
  const types: TypeNode[] = folders.flatMap(([name]) =>
    Array.from({ length: name === "App" ? 6 : 14 }, (_, i): TypeNode => ({
      id: typeId(name, `${name}.T${i}`),
      project: projectId(name),
      ns: name,
      name: `T${i}`,
      qualifiedName: `${name}.T${i}`,
      kind: "class",
      access: "public",
      outer: null,
      generated: false,
      files: [{ path: `${name}/T${i}.cs`, start: 1, end: 41 }],
      metrics: { loc: 40, members: 4 + (i % 5) * 4 },
    })),
  );
  const ref = (project: string, i = 0) => typeId(project, `${project}.T${i}`);
  const edges: Model["edges"] = [
    { from: ref("App"), to: ref("L1"), kind: "call", count: 400 },
    { from: ref("App", 1), to: ref("L2"), kind: "call", count: 300 },
    ...src.map((n, i) => ({ from: ref("App", 2 + (i % 4)), to: ref(n), kind: "call" as const, count: 40 })),
    ...src.map((n, i) => ({ from: ref(n, 1), to: ref(i % 2 ? "L1" : "L2", 2 + i), kind: "call" as const, count: 30 })),
  ];
  return { schema: MODEL_SCHEMA, source: { provider: "test", solution: "Rims.sln" }, projects, types, edges };
}

/** The plan with the children of the land in three bands, north to south, each centred with its belt inside its band. */
function inBands(fresh: CityPlan): CityPlan {
  const rects = [...fresh.rects];
  const index = (id: string) => fresh.ids.indexOf(id);
  const marginOf = new Map<number, number>();
  for (let k = 0; k < (fresh.margins ?? []).length; k += 2) marginOf.set(fresh.margins![k]!, fresh.margins![k + 1]!);
  const room = (i: number) => (marginOf.get(i) ?? 0) + (fresh.ids[i]!.startsWith("~r:") ? LAYOUT.shore : 0);
  const order = [index("p:App"), index("~r:src"), index("~r:libs")];
  const width = Math.max(...order.map((i) => rects[i * 4 + 2]! + 2 * room(i)));
  let z = 0;
  for (const i of order) {
    const m = room(i);
    rects[i * 4] = Math.floor((width - rects[i * 4 + 2]! - 2 * m) / 2) + m;
    rects[i * 4 + 1] = z + m;
    z += rects[i * 4 + 3]! + 2 * m + LAYOUT.landGap;
  }
  const land = index("~root");
  rects[land * 4 + 2] = width + 2 * LAYOUT.landPad;
  rects[land * 4 + 3] = z - LAYOUT.landGap + 2 * LAYOUT.landPad;
  return { ...fresh, rects };
}

CASES.push([
  "rims at the foot of the mountains",
  () => {
    const m = rimModel();
    const fresh = layoutModel(m);
    const banded = layoutModel(m, { plan: inBands(stored(fresh.plan)) });
    return [fresh, banded, layoutModel(m, { plan: stored(banded.plan) }), layoutModel(m, { plan: stored(banded.plan), zoning: someZoning(banded.city, 3) })];
  },
]);

// ------------------------------------------------------------------------------------------------------------ tests

const expected = WRITE ? {} : (JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, string>);
const written: Record<string, string> = {};
const totals = { layouts: 0, nodes: 0, moved: 0, relaid: 0, extended: 0, waysKept: 0, waysRepaired: 0 };
afterAll(() => {
  if (WRITE) writeFileSync(FIXTURE, JSON.stringify(written, null, 2) + "\n");
});

describe("the layout byte for byte", () => {
  it("knows every case of the corpus, and no other", () => {
    if (WRITE) return;
    expect(Object.keys(expected).sort()).toEqual(CASES.map(([name]) => name).sort());
  });

  it.each(CASES)("%s", (name, run) => {
    const layouts = run();
    // Every layout is a city.
    expect(layouts.every(({ city }) => city.nodeCount > 0)).toBe(true);
    for (const { city, report } of layouts) {
      totals.layouts++;
      totals.nodes += city.nodeCount;
      if (!report) continue;
      totals.moved += report.moved;
      totals.relaid += report.relaid.length;
      totals.extended += report.extended.length;
      totals.waysKept += report.waysKept;
      totals.waysRepaired += report.waysRepaired;
    }
    const hash = hashOf(layouts);
    written[name] = hash;
    if (!WRITE) expect(hash).toBe(expected[name]);
  }, 120_000);

  it("gives the same bytes for the same input, case after case", () => {
    const [name, run] = CASES.find(([n]) => n.startsWith("600 types layered seed 1"))!;
    expect(hashOf(run())).toBe(WRITE ? written[name] : expected[name]);
  }, 120_000);

  it("is a large corpus: the layouts above move, relay and extend lots and keep and repair ways", () => {
    // Read from the cases above, which run first; with a filter that leaves them out there is nothing to count.
    if (Object.keys(written).length < CASES.length) return;
    expect(totals.layouts).toBeGreaterThan(150);
    expect(totals.nodes).toBeGreaterThan(150_000);
    for (const key of ["moved", "relaid", "extended", "waysKept", "waysRepaired"] as const) expect(totals[key], key).toBeGreaterThan(0);
  });
});

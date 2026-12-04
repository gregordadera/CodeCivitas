/**
 * The candidates of the planning are computed in two parts (a part from the model alone, kept per model, and a part
 * from the city). They must be exactly what the single computation before gave: compared here, map orders included,
 * with a frozen copy of that computation, over generated models, the shop example and stores laid out again.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildingFormWord, Flag, NodeKind, type Model } from "@codecivitas/core";
import { generateModel } from "@codecivitas/sample";
import { ModelStore } from "../src/store.js";
import {
  candidatesOf,
  isUncertain,
  namespaceOfDistrict,
  ruleOf,
  type Candidates,
  type DistrictCandidate,
  type TypeCandidate,
} from "../src/survey.js";
import { zoningSnapshot, ZoningStore } from "../src/zoning.js";
import { shopModel } from "./fixtures.js";

/** The computation before the split, as it was (the old survey.ts). */
function legacyCandidates(store: ModelStore): Candidates {
  const { city, model } = store;
  const idOf = (node: number) => city.strings[city.idRef[node]!]!;
  const projects = new Map(model.projects.map((p) => [p.id, p]));
  const districtChildren = new Map<number, number>();
  for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.District) districtChildren.set(city.parent[i]!, (districtChildren.get(city.parent[i]!) ?? 0) + 1);
  const districts: DistrictCandidate[] = [];
  const districtAt = new Map<number, DistrictCandidate>();
  for (let i = 0; i < city.nodeCount; i++) {
    if (city.kind[i] !== NodeKind.District || (districtChildren.get(city.parent[i]!) ?? 0) < 2) continue;
    if (city.flags[i]! & Flag.Test) continue;
    const id = idOf(i);
    const formCount = new Map<number, number>();
    let types = 0;
    let generated = 0;
    for (let j = i + 1; j < city.subtreeEnd[i]!; j++) {
      if (city.kind[j] !== NodeKind.Building) continue;
      types++;
      if (city.flags[j]! & Flag.Generated) generated++;
      if (city.form) formCount.set(city.form[j]!, (formCount.get(city.form[j]!) ?? 0) + 1);
    }
    if (types > 0 && generated === types) continue;
    const forms = [...formCount].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([f, n]): [string, number] => [buildingFormWord(f), n]);
    const d: DistrictCandidate = { id, node: i, parent: city.parent[i]!, ns: namespaceOfDistrict(id) ?? store.label(id), types, forms, uses: [], usedBy: 0 };
    districts.push(d);
  }
  // A district whose siblings are all left out has none to be ringed among.
  const kept = new Map<number, number>();
  for (const d of districts) kept.set(d.parent, (kept.get(d.parent) ?? 0) + 1);
  districts.splice(0, districts.length, ...districts.filter((d) => (kept.get(d.parent) ?? 0) >= 2));
  for (const d of districts) districtAt.set(d.node, d);
  districts.sort((a, b) => cmp(idOf(a.parent), idOf(b.parent)) || cmp(a.id, b.id));
  const fanInSets = new Map<string, Set<string>>();
  const fanOutSets = new Map<string, Set<string>>();
  const bases = new Map<string, string[]>();
  const typeById = new Map(model.types.map((t) => [t.id, t]));
  const uses = new Map<DistrictCandidate, Map<string, number>>();
  const homeName = (node: number) => {
    const home = city.parent[node]!;
    const id = idOf(home);
    return namespaceOfDistrict(id) ?? store.label(id);
  };
  for (const e of model.edges) {
    if (e.from === e.to) continue;
    const from = typeById.get(e.from);
    const to = typeById.get(e.to);
    if (!from || !to) continue;
    add(fanOutSets, e.from, e.to);
    add(fanInSets, e.to, e.from);
    if (e.kind === "inherit") {
      const list = bases.get(e.from) ?? [];
      if (list.length < 2 && !list.includes(to.name)) list.push(to.name);
      bases.set(e.from, list);
    }
    if (districts.length === 0) continue;
    const a = store.nodeOf.get(e.from);
    const b = store.nodeOf.get(e.to);
    if (a === undefined || b === undefined) continue;
    const n = e.count > 0 ? e.count : 1;
    for (let p = city.parent[a]!; p > 0; p = city.parent[p]!) {
      const d = districtAt.get(p);
      if (!d || inside(city.subtreeEnd, p, b)) continue;
      const m = uses.get(d) ?? new Map<string, number>();
      const name = homeName(b);
      m.set(name, (m.get(name) ?? 0) + n);
      uses.set(d, m);
    }
    for (let p = city.parent[b]!; p > 0; p = city.parent[p]!) {
      const d = districtAt.get(p);
      if (d && !inside(city.subtreeEnd, p, a)) d.usedBy += n;
    }
  }
  for (const [d, m] of uses) d.uses = [...m].sort((x, y) => y[1] - x[1] || cmp(x[0], y[0])).slice(0, 3);
  const types: TypeCandidate[] = [];
  for (const t of model.types) {
    if (t.generated) continue;
    const node = store.nodeOf.get(t.id);
    if (node === undefined || city.kind[node] !== NodeKind.Building) continue;
    const rule = ruleOf(t, projects.get(t.project));
    if (!isUncertain(rule, t.kind)) continue;
    types.push({ id: t.id, node, home: city.parent[node]!, type: t, rule });
  }
  types.sort((a, b) => cmp(idOf(a.home), idOf(b.home)) || cmp(a.type.qualifiedName, b.type.qualifiedName) || cmp(a.id, b.id));
  const wanted = new Set(types.map((t) => t.id));
  const members = new Map<string, string[]>();
  for (const m of model.members ?? []) {
    if (!wanted.has(m.type) || m.kind === "constructor" || m.kind === "destructor" || m.kind === "operator") continue;
    const list = members.get(m.type) ?? [];
    if (list.length < 4 && !list.includes(m.name)) list.push(m.name);
    members.set(m.type, list);
  }
  const position = new Map<string, number>();
  districts.forEach((d, i) => position.set(d.id, i));
  types.forEach((t, i) => position.set(t.id, districts.length + i));
  const count = (m: Map<string, Set<string>>) => new Map([...m].map(([k, v]) => [k, v.size]));
  return { districts, types, members, bases, fanIn: count(fanInSets), fanOut: count(fanOutSets), position };
}

function inside(subtreeEnd: Int32Array, root: number, node: number): boolean {
  return node >= root && node < subtreeEnd[root]!;
}
function add(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Everything of the candidates as text, maps and sets with their order. */
const canonical = (c: Candidates) =>
  JSON.stringify(c, (_k, v: unknown) => (v instanceof Map ? { map: [...v] } : v instanceof Set ? { set: [...v] } : ArrayBuffer.isView(v) ? Array.from(v as Uint8Array) : v));

function same(store: ModelStore): void {
  const now = canonical(candidatesOf(store));
  const before = canonical(legacyCandidates(store));
  expect(now.length).toBe(before.length);
  expect(now === before).toBe(true);
}

/** A zoning with rings for a few districts and forms for a few types, so the layout and the forms change. */
function zoned(store: ModelStore, seed: number): ZoningStore {
  const z = ZoningStore.open(mkdtempSync(join(tmpdir(), "codecivitas-survey-")), store.model.source.solution);
  const c = candidatesOf(store);
  const rings = ["core", "middle", "edge"] as const;
  c.districts.slice(0, 12).forEach((d, i) => z.set({ id: d.id, name: d.ns, kind: "district" }, { by: "agent", agent: "Test" }, { ring: rings[(i + seed) % 3], reason: "test" }));
  const forms = ["factory", "warehouse", "post", "shop"] as const;
  c.types.slice(0, 20).forEach((t, i) => z.set({ id: t.id, name: t.type.qualifiedName, kind: t.type.kind }, { by: i % 2 ? "user" : "agent", agent: "Test" }, { form: forms[i % 4], place: i % 3 === 0 ? "square" : "normal", reason: "test" }));
  return z;
}

describe("candidates of the planning in two parts", () => {
  it("are what the single computation gave, for the shop example and generated models", () => {
    same(new ModelStore(shopModel(), null));
    const models: Model[] = [
      generateModel({ types: 120, seed: 1 }),
      generateModel({ types: 600, seed: 2 }),
      generateModel({ types: 600, seed: 3, usage: false, references: false }),
      generateModel({ types: 2000, seed: 4 }),
      generateModel({ types: 2000, seed: 5, members: false }),
      generateModel({ types: 300, seed: 6, projects: 1 }),
    ];
    for (const model of models) same(new ModelStore(model, null));
  }, 60_000);

  it("are what it gave for edges of weight 0, edges to themselves and districts without siblings", () => {
    const model = generateModel({ types: 400, seed: 11 });
    model.edges[0]!.count = 0;
    model.edges.push({ ...model.edges[1]!, to: model.edges[1]!.from });
    // One project with one namespace: no district has a sibling.
    same(new ModelStore(model, null));
    const flat = generateModel({ types: 80, seed: 12, projects: 1 });
    for (const t of flat.types) t.ns = "Flat";
    flat.types.forEach((t) => (t.qualifiedName = `Flat.${t.name}`));
    try {
      same(new ModelStore(flat, null));
    } catch (e) {
      // A model this edit makes invalid (two types of one name) is refused by the store; nothing to compare then.
      expect((e as Error).message).toMatch(/conformance/);
    }
  });

  it("share the part from the model between the stores of one model, and are what it gave after a new layout", () => {
    const model = generateModel({ types: 2000, seed: 21 });
    const first = new ModelStore(model, null);
    const a = candidatesOf(first);
    for (let seed = 0; seed < 3; seed++) {
      const z = zoned(first, seed);
      const again = first.relaid({ plan: first.plan, zoning: (m) => zoningSnapshot(z, m.types) });
      same(again);
      const b = candidatesOf(again);
      expect(b).not.toBe(a);
      expect(b.fanIn).toBe(a.fanIn);
      expect(b.bases).toBe(a.bases);
    }
    // A store of another model (the same file read again) computes its own part.
    const other = new ModelStore(structuredClone(model), null);
    expect(candidatesOf(other).fanIn).not.toBe(a.fanIn);
    same(other);
  }, 60_000);
});

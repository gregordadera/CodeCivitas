import { describe, expect, it } from "vitest";
import {
  attachUsage,
  buildCity,
  buildSymbolIndex,
  checkModel,
  decodeCity,
  deriveModel,
  encodeCity,
  namespaceChain,
  namespaceId,
  normalizeModel,
  readUsage,
  type CityPackage,
  type Issue,
  type Model,
} from "@codecivitas/core";
import { candidatesInOrder, gridRoute } from "../src/layout/landscape.js";
import { generateModel } from "../../sample/src/generator.js";
import { simulateUsage } from "../../sample/src/usage.js";
import { createRandom, makeModel, type EdgeSpec, type ProjectSpec, type TypeSpec } from "./model-builder.js";

/**
 * The faster build of the city package gives the same bytes as before. Each fast path is compared
 * here with the plain way it replaced, kept in this file as the reference: the order of the candidates of a way, the
 * search grid reused between searches, the base64 of the columns, the duplicate relations of `checkModel`, the
 * islands of the lens Unused, the edges per district and city, and the namespaces of the symbol index.
 */

declare function btoa(data: string): string;

/** Random models with folders, nested namespaces, tests, unknown ends, duplicates and member relations. */
function randomModel(seed: number): Model {
  const r = createRandom(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
  const projects: ProjectSpec[] = [];
  for (let p = 0, n = int(1, 8); p < n; p++) projects.push({ name: `P${p}`, folder: pick([null, "src", "src/a", "lib"]), isTest: r() < 0.15 });
  const types: TypeSpec[] = [];
  for (const p of projects) {
    for (let t = 0, n = int(0, 30); t < n; t++) types.push({ project: p.name, ns: pick([p.name, `${p.name}.Core`, `${p.name}.Core.Deep`, ""]), name: `${pick(["Order", "Repo", "Handler", "View"])}${t}${r() < 0.1 ? "<T>" : ""}`, loc: int(5, 300), members: int(0, 30) });
  }
  const ref = (t: TypeSpec) => `${t.project}|${t.ns === "" ? "" : `${t.ns}.`}${t.name}`;
  const edges: EdgeSpec[] = [];
  for (let e = 0, n = types.length * 3; e < n && types.length > 0; e++) edges.push([ref(pick(types)), ref(pick(types)), pick(["call", "use", "inherit", "odd"]), int(1, 20)]);
  const model = makeModel(projects, types, edges, `R${seed}.sln`);
  // Faults: duplicate edges, unknown ends, duplicate type IDs.
  for (let k = 0; k < 5 && model.edges.length > 0; k++) {
    const e = pick(model.edges);
    if (r() < 0.4) model.edges.push({ ...e });
    else if (r() < 0.5) model.edges.push({ ...e, from: "t:Nowhere|X" });
    else model.edges.push({ ...e, to: e.from });
  }
  if (model.types.length > 1 && r() < 0.3) model.types.push({ ...model.types[0]! });
  return model;
}

describe("the candidates of a way, cheapest first", () => {
  it("come in the order of a stable sort by cost, ties in the order given", () => {
    const r = createRandom(5);
    for (let round = 0; round < 200; round++) {
      // A part of the candidates (`route` takes one tier, or all of them), from a buffer longer than they are.
      const all = Math.floor(r() * 300);
      const from = Math.floor(r() * (all + 1));
      const to = from + Math.floor(r() * (all - from + 1));
      const cost = Float64Array.from({ length: all + 5 }, () => Math.floor(r() * 20) / 2);
      const sorted = Array.from({ length: to - from }, (_, k) => from + k).sort((u, v) => cost[u]! - cost[v]!);
      const next = candidatesInOrder(cost, new Int32Array(all + 5), from, to);
      const taken: number[] = [];
      for (let k = next(); k >= 0; k = next()) taken.push(k);
      expect(taken).toEqual(sorted);
    }
  });
});

describe("the grid search, run again and again", () => {
  it("finds the same way before and after a larger search", () => {
    const a = { x0: 0, z0: 0, x1: 100, z1: 100 };
    const b = { x0: 300, z0: 0, x1: 400, z1: 100 };
    const box = { x0: 107, z0: 0, x1: 150, z1: 10 };
    const bounds = { x0: 0, z0: 0, x1: 400, z1: 100 };
    const small = () => gridRoute(a, b, [box], bounds, 2, 2, [50, 50], [350, 50], [50], [50]);
    const first = small();
    // Many boxes and lines: more states than the first search had.
    const many = Array.from({ length: 40 }, (_, k) => ({ x0: 1000 + k * 30, z0: (k % 5) * 40, x1: 1015 + k * 30, z1: (k % 5) * 40 + 20 }));
    const big = gridRoute({ x0: 900, z0: 0, x1: 950, z1: 50 }, { x0: 2300, z0: 150, x1: 2400, z1: 250 }, many, { x0: 880, z0: -20, x1: 2420, z1: 270 }, 2, 2, [925, 25], [2350, 200], [925], [25]);
    expect(big).not.toBeNull();
    expect(small()).toEqual(first);
    expect(first).not.toBeNull();
  });
});

/** The base64 of the columns as before: one binary string, `btoa`. */
function referenceBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

describe("the columns in base64", () => {
  const city = buildCity(generateModel({ types: 300, seed: 3 })).city;
  const columnsOf = (c: CityPackage) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(c)) if (ArrayBuffer.isView(v)) out[k] = referenceBase64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    // The relations travel packed (`relFrom`, `relBits`; lens-relations.test.ts): here the plain ones, as they are.
    const r = c.relations;
    if (r) Object.assign(out, { relStart: referenceBase64(new Uint8Array(r.start.buffer, r.start.byteOffset, r.start.byteLength)), relOuter: referenceBase64(new Uint8Array(r.outer.buffer)), relCities: referenceBase64(new Uint8Array(r.cities.buffer)), relRanks: referenceBase64(new Uint8Array(r.ranks.buffer)) });
    return out;
  };
  /** The columns of the encoded package without the packed ones of the relations. */
  const encodedColumns = (c: CityPackage) => {
    const { relFrom: _from, relBits: _bits, relHeavy: _heavy, ...rest } = encodeCity(c).columns;
    return rest;
  };

  it("are the text btoa gives, for every column and every length", () => {
    expect(encodedColumns(city)).toEqual(columnsOf(city));
    for (let n = 0; n < 40; n++) {
      const c = { ...city, crossingPath: Float32Array.from({ length: n }, (_, i) => i * 1.5 - 7) };
      expect(encodeCity(c).columns.crossingPath).toBe(referenceBase64(new Uint8Array(c.crossingPath.buffer)));
    }
  });

  it("are the same without TextDecoder, and decode to the package", () => {
    const keep = globalThis.TextDecoder;
    try {
      (globalThis as { TextDecoder?: unknown }).TextDecoder = undefined;
      expect(encodedColumns(city)).toEqual(columnsOf(city));
      expect(encodeCity(city).columns.relFrom).toBeDefined();
    } finally {
      globalThis.TextDecoder = keep;
    }
    const again = decodeCity(encodeCity(city));
    expect(Array.from(again.lot)).toEqual(Array.from(city.lot));
    expect(Array.from(again.crossingPath!)).toEqual(Array.from(city.crossingPath!));
    expect(Array.from(again.relations!.from)).toEqual(Array.from(city.relations!.from));
    expect(Array.from(again.relations!.locations)).toEqual(Array.from(city.relations!.locations));
  });
});

/** `checkModel` for the relations as before, with strings as keys: the issues about edges and member edges. */
function referenceEdgeIssues(model: Model): Issue[] {
  const issues: Issue[] = [];
  const err = (code: string, at: string, message: string) => issues.push({ level: "error", code, at, message });
  const warn = (code: string, at: string, message: string) => issues.push({ level: "warning", code, at, message });
  const types = new Set(model.types.map((t) => t.id));
  const memberIds = new Map<string, string>();
  model.members?.forEach((m) => memberIds.set(m.id, m.type));
  const typeEdgeKeys = new Set(model.edges.map((e) => `${e.from}\u0000${e.to}\u0000${e.kind}`));
  const memberEdgeKeys = new Set<string>();
  model.memberEdges?.forEach((e, i) => {
    const at = `/memberEdges/${i}`;
    const fromType = memberIds.get(e.from);
    const toType = memberIds.get(e.to);
    if (!fromType && model.members) err("unknown-edge-end", `${at}/from`, `Member edge source "${e.from}" is not a known member`);
    if (!toType && model.members) err("unknown-edge-end", `${at}/to`, `Member edge target "${e.to}" is not a known member`);
    if (e.from === e.to) warn("self-edge", at, `Member edge from "${e.from}" to itself`);
    if (!Number.isInteger(e.count) || e.count < 1) err("bad-count", `${at}/count`, `Count must be a whole number of at least 1`);
    const key = `${e.from}\u0000${e.to}\u0000${e.kind}`;
    if (memberEdgeKeys.has(key)) err("duplicate-edge", at, `Member edges must be aggregated per (from, to, kind)`);
    memberEdgeKeys.add(key);
    if (fromType && toType && fromType !== toType && !typeEdgeKeys.has(`${fromType}\u0000${toType}\u0000${e.kind}`)) {
      warn("member-edge-without-type-edge", at, `No ${e.kind} edge from "${fromType}" to "${toType}" for this member edge`);
    }
  });
  const edgeKeys = new Set<string>();
  model.edges.forEach((e, i) => {
    const at = `/edges/${i}`;
    if (!types.has(e.from)) err("unknown-edge-end", `${at}/from`, `Edge source "${e.from}" is not a known type`);
    if (!types.has(e.to)) err("unknown-edge-end", `${at}/to`, `Edge target "${e.to}" is not a known type`);
    if (e.from === e.to) warn("self-edge", at, `Edge from "${e.from}" to itself`);
    const key = `${e.from}\u0000${e.to}\u0000${e.kind}`;
    if (edgeKeys.has(key)) err("duplicate-edge", at, `Edges must be aggregated per (from, to, kind)`);
    edgeKeys.add(key);
  });
  return issues;
}

describe("checkModel with numbers for the ends of relations", () => {
  const edgeIssue = (i: Issue) => i.at.startsWith("/edges/") || i.at.startsWith("/memberEdges/");

  it("reports the relations of random models as the string keys did", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const model = randomModel(seed);
      expect(checkModel(model).filter(edgeIssue), `seed ${seed}`).toEqual(referenceEdgeIssues(model));
    }
  });

  it("does the same with members, member relations and their faults", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const model = generateModel({ types: 120, seed });
      const r = createRandom(seed);
      const members = model.members!;
      const relations = model.memberEdges!;
      relations.push({ ...relations[0]! });
      relations.push({ from: members[1]!.id, to: members[1]!.id, kind: "call", count: 0 });
      relations.push({ from: "m:Nowhere|A.b", to: members[2]!.id, kind: "use", count: 1 });
      for (let k = 0; k < 10; k++) relations.push({ from: members[Math.floor(r() * members.length)]!.id, to: members[Math.floor(r() * members.length)]!.id, kind: k % 2 ? "call" : "weird", count: 1 });
      members[3]!.type = "t:Nowhere|Gone";
      expect(checkModel(model).filter(edgeIssue), `seed ${seed}`).toEqual(referenceEdgeIssues(model));
    }
  });
});

describe("islands of the lens Unused from the numbered relations", () => {
  it("are the islands of the relations of the model", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const model = generateModel({ types: 150 + seed * 20, seed, members: seed % 2 === 0 });
      if (seed % 3 === 0) simulateUsage(model, seed + 1);
      const built = buildCity(model);
      const plain = structuredClone(built.city);
      attachUsage(plain, model, readUsage(model));
      expect(built.city.usageInfo, `seed ${seed}`).toEqual(plain.usageInfo);
      expect(Array.from(built.city.usage ?? [])).toEqual(Array.from(plain.usage ?? []));
    }
  });

  it("are found at all in the sample", () => {
    const islands = [1, 2, 3, 4, 5].flatMap((seed) => buildCity(generateModel({ types: 600, seed })).city.usageInfo?.islands ?? []);
    expect(islands.length).toBeGreaterThan(0);
  });
});

describe("edges per district and city", () => {
  it("are summed per (from, to, kind) and sorted as with a map of keys", () => {
    for (let seed = 1; seed <= 15; seed++) {
      const derived = deriveModel(normalizeModel(seed % 2 ? randomModel(seed) : generateModel({ types: 200 + 50 * seed, seed })));
      const { hierarchy: h, model } = derived;
      const reference = (count: number, fromOf: (e: number) => number, toOf: (e: number) => number, kind: Uint8Array, locations: Uint32Array, edges: Uint32Array | null) => {
        const sums = new Map<number, [number, number]>();
        for (let e = 0; e < count; e++) {
          const from = fromOf(e);
          const to = toOf(e);
          if (from === to || from < 0 || to < 0) continue;
          const key = (from * h.count + to) * 8 + kind[e]!;
          const s = sums.get(key) ?? [0, 0];
          s[0] += locations[e]!;
          s[1] += edges ? edges[e]! : 1;
          sums.set(key, s);
        }
        return [...sums].sort((u, v) => u[0] - v[0]).map(([key, [l, n]]) => [Math.floor(key / 8 / h.count), Math.floor(key / 8) % h.count, key % 8, l, n]);
      };
      const rows = (a: typeof derived.districtEdges) => Array.from({ length: a.count }, (_, i) => [a.from[i], a.to[i], a.kind[i], a.locations[i], a.edges[i]]);
      expect(rows(derived.districtEdges)).toEqual(reference(model.edges.count, (e) => h.typeGroup[model.edges.from[e]!]!, (e) => h.typeGroup[model.edges.to[e]!]!, model.edges.kind, model.edges.locations, null));
      const cityOf = (g: number) => (h.project[g]! >= 0 ? h.projectGroup[h.project[g]!]! : -1);
      const d = derived.districtEdges;
      expect(rows(derived.cityEdges)).toEqual(reference(d.count, (e) => cityOf(d.from[e]!), (e) => cityOf(d.to[e]!), d.kind, d.locations, d.edges));
    }
  });
});

describe("the symbol index", () => {
  it("labels and resolves the namespaces of every type, also when a type ID looks like a namespace", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const model = randomModel(seed);
      const t0 = model.types[0];
      const ns0 = t0 ? namespaceChain(t0.ns)[0] : undefined;
      if (seed % 4 === 0 && t0 && ns0 !== undefined) {
        // A type with the ID of a namespace entered before (a reserved prefix), then another type of the same
        // namespace: the namespace wins again.
        model.types.push({ ...t0, id: namespaceId(t0.project, ns0) });
        model.types.push({ ...t0, id: `${t0.id}.Again`, name: `${t0.name}Again`, qualifiedName: `${t0.qualifiedName}Again` });
      }
      const index = buildSymbolIndex(model);
      const last = new Map<string, string>();
      for (const t of model.types) {
        last.set(t.id, t.qualifiedName);
        for (const ns of namespaceChain(t.ns)) last.set(namespaceId(t.project, ns), ns);
      }
      for (const [id, label] of last) expect(index.label(id), `seed ${seed} ${id}`).toBe(label);
      for (const t of model.types) for (const ns of namespaceChain(t.ns)) expect(index.resolve(ns).ok).toBe(true);
    }
  });
});

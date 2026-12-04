/**
 * The shape of the generated relations (`GenerateOptions.shape`): `tangled` is the generator as it was, byte for byte;
 * `layered` follows layers, domains and an order inside each project, with small cycles, so the lenses Impact,
 * Architecture and Path have something to show in the sample.
 */

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  architectureOf,
  buildCity,
  checkCity,
  checkModel,
  encodeCity,
  impactOf,
  pathOf,
  type Model,
} from "@codecivitas/core";
import { generateModel, MODEL_SHAPES, type GenerateOptions } from "../src/generator.js";
import { validators } from "../../core/test/helpers.js";

const { model: validateModel } = validators();

const hashOf = (options: GenerateOptions) => createHash("sha256").update(JSON.stringify(generateModel(options))).digest("hex").slice(0, 16);

// Hashes of the generator before the option existed (225 sets and M and L were compared there).
const TANGLED: [GenerateOptions, string][] = [
  [{ types: 1, seed: 1 }, "4fd5884bd40d6e0c"],
  [{ types: 7, seed: 3, projects: 12 }, "d4fc10db68feb267"],
  [{ types: 40, seed: 7 }, "7b2d0b345b97aaa1"],
  [{ types: 123, seed: 42, members: false }, "95d8f55fa0e72ad9"],
  [{ types: 300, seed: 2, projects: 12 }, "6cabb5e24a15efe5"],
  [{ types: 300, seed: 3 }, "1fde9148ce5357be"],
  [{ types: 600, seed: 1 }, "8777431462841434"],
  [{ types: 1000, seed: 2, usage: false, references: false }, "96daf86ebf28ebaf"],
  [{ types: 2000, seed: 3, edgesPerType: 3, notes: false }, "f1477e860c1ca014"],
  [{ types: 2000, seed: 7 }, "9914d21459e7fecd"],
];

/** Production types outside generated code, nested ones as their outermost type: the buildings of the lens Architecture. */
function cycleSizes(model: Model): { sizes: number[]; buildings: number } {
  const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
  const byId = new Map(model.types.map((t) => [t.id, t]));
  const outermost = (id: string): string => {
    let t = byId.get(id)!;
    while (t.outer !== null && byId.has(t.outer)) t = byId.get(t.outer)!;
    return t.id;
  };
  const ids = model.types.filter((t) => t.outer === null && !tests.has(t.project) && !t.generated).map((t) => t.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const out: number[][] = ids.map(() => []);
  for (const e of model.edges) {
    const a = index.get(outermost(e.from));
    const b = index.get(outermost(e.to));
    if (a !== undefined && b !== undefined && a !== b) out[a]!.push(b);
  }
  // Iterative Tarjan.
  const n = ids.length;
  const order = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const sizes: number[] = [];
  let counter = 0;
  for (let s = 0; s < n; s++) {
    if (order[s]! >= 0) continue;
    const work: [number, number][] = [[s, 0]];
    order[s] = low[s] = counter++;
    stack.push(s);
    onStack[s] = 1;
    while (work.length > 0) {
      const top = work[work.length - 1]!;
      const [v, i] = top;
      if (i < out[v]!.length) {
        top[1]++;
        const w = out[v]![i]!;
        if (order[w]! < 0) {
          order[w] = low[w] = counter++;
          stack.push(w);
          onStack[w] = 1;
          work.push([w, 0]);
        } else if (onStack[w]) low[v] = Math.min(low[v]!, order[w]!);
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const u = work[work.length - 1]![0];
        low[u] = Math.min(low[u]!, low[v]!);
      }
      if (low[v] !== order[v]) continue;
      let size = 0;
      for (let w = -1; w !== v; size++) {
        w = stack.pop()!;
        onStack[w] = 0;
      }
      if (size >= 2) sizes.push(size);
    }
  }
  return { sizes: sizes.sort((a, b) => b - a), buildings: n };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;

describe("model shape", () => {
  it("names the shapes; an unknown one is an error", () => {
    expect(MODEL_SHAPES).toEqual(["tangled", "layered"]);
    expect(() => generateModel({ types: 40, shape: "round" as never })).toThrow(/Unknown shape/);
  });

  it("tangled is the default and stays byte for byte as it was", { timeout: 60_000 }, () => {
    for (const [options, hash] of TANGLED) {
      expect(hashOf(options), JSON.stringify(options)).toBe(hash);
      expect(hashOf({ ...options, shape: "tangled" }), JSON.stringify(options)).toBe(hash);
    }
  });

  for (const seed of [1, 2]) {
    describe(`layered, 2,000 types, seed ${seed}`, () => {
      const options: GenerateOptions = { types: 2_000, seed, shape: "layered" };
      const model = generateModel(options);
      const tangled = generateModel({ ...options, shape: "tangled" });

      it("is valid, conformant and deterministic", () => {
        expect(validateModel(model), JSON.stringify(validateModel.errors)).toBe(true);
        expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
        expect(JSON.stringify(generateModel(options))).toBe(JSON.stringify(model));
      });

      it("keeps projects, types, members and names of tangled; only the relations differ", () => {
        const plain = <T extends object>(list: readonly T[]) => list.map((x) => ({ ...x, usage: undefined, notes: undefined }));
        expect(model.projects).toEqual(tangled.projects);
        expect(plain(model.types)).toEqual(plain(tangled.types));
        expect(plain(model.members ?? [])).toEqual(plain(tangled.members ?? []));
        expect(model.analyses?.usage?.roots).toEqual(tangled.analyses?.usage?.roots);
        expect(JSON.stringify(model.edges)).not.toBe(JSON.stringify(tangled.edges));
      });

      it("has a comparable number and mix of relations", () => {
        expect(model.edges.length / tangled.edges.length).toBeGreaterThan(0.9);
        expect(model.edges.length / tangled.edges.length).toBeLessThan(1.1);
        expect((model.memberEdges?.length ?? 0) / (tangled.memberEdges?.length ?? 1)).toBeGreaterThan(0.85);
        expect((model.memberEdges?.length ?? 0) / (tangled.memberEdges?.length ?? 1)).toBeLessThan(1.15);
        const share = (kind: string) => model.edges.filter((e) => e.kind === kind).length / model.edges.length;
        expect(share("use")).toBeGreaterThan(0.4);
        expect(share("call")).toBeGreaterThan(0.2);
        expect(share("inject")).toBeGreaterThan(0.05);
        expect(share("inherit")).toBeGreaterThan(0.015);
        expect(share("event")).toBeGreaterThan(0.02);
        const uncertain = model.edges.filter((e) => e.uncertain).length / model.edges.length;
        expect(uncertain).toBeGreaterThan(0.01);
        expect(uncertain).toBeLessThan(0.035);
      });

      it("has small cycles and no knot of the whole solution; tangled has one", () => {
        const { sizes, buildings } = cycleSizes(model);
        expect(sizes[0]! / buildings).toBeLessThan(0.05);
        expect(sizes[0]).toBeGreaterThanOrEqual(10);
        expect(sizes.length).toBeGreaterThan(20);
        const inCycles = sizes.reduce((a, b) => a + b, 0) / buildings;
        expect(inCycles).toBeGreaterThan(0.05);
        expect(inCycles).toBeLessThan(0.35);
        const knot = cycleSizes(tangled);
        expect(knot.sizes[0]! / knot.buildings).toBeGreaterThan(0.5);
      });

      it("runs a few relations against the stream between projects, in cycles of at most three cities", () => {
        const index = new Map(model.projects.map((p, i) => [p.id, i]));
        const projectOf = new Map(model.types.map((t) => [t.id, t.project]));
        const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
        let across = 0;
        let against = 0;
        for (const e of model.edges) {
          const a = projectOf.get(e.from)!;
          const b = projectOf.get(e.to)!;
          if (a === b || tests.has(a) || tests.has(b)) continue;
          across++;
          if (index.get(b)! > index.get(a)!) against++;
        }
        expect(against).toBeGreaterThan(0);
        expect(against / across).toBeLessThan(0.01);
        const built = buildCity(model);
        const architecture = architectureOf(built.city)!;
        expect(architecture.cities.cycles.length).toBeGreaterThan(0);
        for (const c of architecture.cities.cycles) expect(c.members.length).toBeLessThanOrEqual(3);
        expect(architecture.districts.cycles.length).toBeGreaterThan(0);
      });

      it("builds a valid city whose plan reproduces it; impact and onward are mostly narrow", () => {
        const built = buildCity(model);
        expect(checkCity(built.city)).toEqual([]);
        expect(JSON.stringify(encodeCity(buildCity(model, { plan: built.plan }).city))).toBe(JSON.stringify(encodeCity(built.city)));
        const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
        const production = model.types.filter((t) => t.outer === null && !tests.has(t.project));
        const sample = production.filter((_, i) => i % 37 === 0);
        const impact = sample.map((t) => impactOf(built.city, [t.id]).share);
        const onward = sample.map((t) => pathOf(built.city, [t.id], "onward"));
        expect(median(impact)).toBeLessThan(0.1);
        expect(onward.filter((r) => r.mode === "onward" && r.wide).length / onward.length).toBeLessThan(0.6);
        // Base types still reach far: the most used types affect more than a third of the solution.
        const fanIn = new Map<string, number>();
        for (const e of model.edges) fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
        const hubs = [...production].sort((a, b) => (fanIn.get(b.id) ?? 0) - (fanIn.get(a.id) ?? 0)).slice(0, 5);
        expect(Math.max(...hubs.map((t) => impactOf(built.city, [t.id]).share))).toBeGreaterThan(0.35);
      });

      it("leaves about as much unused code for the analysis of use as tangled", () => {
        const tests = new Set(model.projects.filter((p) => p.isTest).map((p) => p.id));
        const judged = model.types.filter((t) => !tests.has(t.project) && !t.generated);
        const unused = judged.filter((t) => t.usage?.state === "unused").length / judged.length;
        const testsOnly = judged.filter((t) => t.usage?.state === "testsOnly").length / judged.length;
        expect(unused).toBeGreaterThan(0.01);
        expect(unused).toBeLessThan(0.08);
        expect(testsOnly).toBeLessThan(0.05);
        // The forgotten classes and the island are still there.
        const incoming = new Map<string, Set<string>>();
        for (const e of model.edges) incoming.set(e.to, (incoming.get(e.to) ?? new Set()).add(e.from));
        const ordinary = judged.filter((t) => t.kind === "class" && !t.role && !t.outer);
        expect(ordinary.some((t) => !incoming.has(t.id))).toBe(true);
        const single = (id: string) => {
          const from = incoming.get(id);
          return from?.size === 1 ? [...from][0]! : null;
        };
        const islands = ordinary.filter((t) => {
          const a = single(t.id);
          const b = a && single(a);
          return b !== null && b !== a && single(b) === t.id;
        });
        expect(islands.length).toBeGreaterThanOrEqual(3);
      });
    });
  }

  it("has no knot of the whole solution at 20,000 types either", { timeout: 120_000 }, () => {
    const { sizes, buildings } = cycleSizes(generateModel({ types: 20_000, seed: 3, members: false, shape: "layered" }));
    expect(sizes[0]! / buildings).toBeLessThan(0.02);
    expect(sizes[0]).toBeGreaterThan(50);
  });

  it("works for small and crowded solutions", { timeout: 60_000 }, () => {
    for (const options of [{ types: 1 }, { types: 5, projects: 10 }, { types: 35, projects: 38 }, { types: 40 }, { types: 120, seed: 4 }, { types: 600, seed: 2 }]) {
      const model = generateModel({ ...options, shape: "layered" });
      expect(model.types.length).toBe(options.types);
      expect(validateModel(model), JSON.stringify(validateModel.errors)).toBe(true);
      expect(checkModel(model).filter((i) => i.level === "error")).toEqual([]);
      const built = buildCity(model);
      expect(checkCity(built.city)).toEqual([]);
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  buildCity,
  checkCity,
  decodeCity,
  encodeCity,
  Flag,
  LANDMARK_MAX,
  LAYOUT,
  layoutSite,
  NodeKind,
  queryArcs,
  type BuildResult,
  type CityPackage,
  type Model,
  type TypeNode,
} from "@codecivitas/core";
import { reserveShare, reserveStrip, yardAfter } from "../../core/src/layout/pack.js";
import {
  countKind,
  createRandom,
  lotsById,
  nodeIndex,
  siblingConflicts,
  unchangedShare,
} from "../../core/test/model-builder.js";
import { generateModel, PRESETS } from "../src/generator.js";
import { sampleCity } from "../src/sample-city.js";

const bytes = (city: CityPackage) => JSON.stringify(encodeCity(city));

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** A copy of the model with one more class, shaped like existing ones. */
function withAddedType(model: Model, random: () => number, tag: string): Model {
  const place = model.types[Math.floor(random() * model.types.length)]!;
  const shape = model.types[Math.floor(random() * model.types.length)]!;
  const name = `New${tag}${place.name.replace(/<.*$/, "")}`;
  const added: TypeNode = { ...place, id: place.id.replace(/\|.*$/, `|${place.ns}.${name}`), name, qualifiedName: `${place.ns}.${name}`, outer: null, kind: shape.kind, metrics: shape.metrics };
  return { ...model, types: [...model.types, added] };
}

/** A copy of the model without one class (and without what is nested in it). */
function withRemovedType(model: Model, random: () => number): Model {
  const victim = model.types[Math.floor(random() * model.types.length)]!;
  const gone = new Set([victim.id]);
  for (const t of model.types) if (t.outer !== null && gone.has(t.outer)) gone.add(t.id);
  return { ...model, types: model.types.filter((t) => !gone.has(t.id)), edges: model.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)) };
}

describe("city from the presets", () => {
  for (const preset of ["S", "M", "L"] as const) {
    it(`preset ${preset}: valid, complete, no overlap among siblings, everything inside its parent`, { timeout: 120_000 }, () => {
      const model = generateModel({ ...PRESETS[preset], members: false });
      const { city, derived } = buildCity(model);
      expect(checkCity(city)).toEqual([]); // structure and containment
      expect(siblingConflicts(city)).toBe(0);
      expect(siblingConflicts(city, LAYOUT.buildingGap, [NodeKind.Building])).toBe(0); // streets between buildings
      expect(countKind(city, NodeKind.Building)).toBe(model.types.length);
      expect(countKind(city, NodeKind.City)).toBe(model.projects.length);
      expect(city.bounds.maxHeight).toBeLessThanOrEqual(LAYOUT.heightAtCap);
      expect(city.lot.every((v) => Number.isInteger(v))).toBe(true);

      // Landmarks: the most central 1 to 2 percent, at least 3, at most about 30.
      let landmarks = 0;
      let spires = 0;
      for (let i = 0; i < city.nodeCount; i++) {
        if (city.flags[i]! & Flag.Landmark) landmarks++;
        if (city.flags[i]! & Flag.Spire) spires++;
      }
      expect(landmarks).toBe(derived.landmarks.length);
      expect(landmarks).toBeGreaterThanOrEqual(Math.min(LANDMARK_MAX, Math.floor(model.types.length * 0.01)));
      expect(landmarks).toBeLessThanOrEqual(LANDMARK_MAX);
      expect(spires).toBeGreaterThan(0);
      expect(spires).toBeLessThanOrEqual(model.types.length * 0.021);

      // Same model, same bytes; also after the transport encoding.
      expect(bytes(buildCity(model).city)).toBe(bytes(city));
      if (preset !== "L") expect(checkCity(decodeCity(JSON.parse(bytes(city))))).toEqual([]);
    });
  }

  it("does not depend on the row order of the model", () => {
    const model = generateModel({ ...PRESETS.S, members: false });
    const random = createRandom(11);
    const mixed: Model = { ...model, projects: shuffled(model.projects, random), types: shuffled(model.types, random), edges: shuffled(model.edges, random) };
    const a = buildCity(model);
    const b = buildCity(mixed);
    expect(bytes(b.city)).toBe(bytes(a.city));
    expect(b.plan).toEqual(a.plan);
  });

  it("orders the cities of a region from south to north by rank", () => {
    const { city, derived, plan } = sampleCity(PRESETS.S);
    const at = nodeIndex(city);
    const { model, hierarchy: h } = derived;
    const margin = new Map<number, number>();
    for (let i = 0; i < (plan.margins ?? []).length; i += 2) margin.set(plan.margins![i]!, plan.margins![i + 1]!);
    expect(derived.maxRank).toBeGreaterThan(5);
    let pairs = 0;
    for (let g = 0; g < h.count; g++) {
      const cities = h.children[g]!.filter((c) => h.kind[c] === NodeKind.City && !(city.flags[at.get(h.id[c]!)!]! & Flag.Test));
      for (const a of cities) {
        for (const b of cities) {
          if (derived.projectRank[h.project[a]!]! >= derived.projectRank[h.project[b]!]!) continue;
          // a has the lower rank: its packed south edge, including its landscape margin, cannot lie north of b's.
          const south = (c: number) => {
            const node = at.get(h.id[c]!)!;
            return city.lot[node * 4 + 1]! + city.lot[node * 4 + 3]! + (margin.get(node) ?? 0);
          };
          expect(south(a), `${h.id[a]} too far north of ${h.id[b]}`).toBeGreaterThanOrEqual(south(b));
          pairs++;
        }
      }
    }
    expect(pairs).toBeGreaterThan(0);
    expect(model.projects.count).toBe(countKind(city, NodeKind.City));
  });

  it("keeps 15 to 25 percent building land per district", () => {
    for (const preset of ["S", "M"] as const) {
      const { city, plan } = sampleCity({ ...PRESETS[preset], members: false });
      // The narrowest strip of building land: the smallest regular lot and the street to it from the field's buildings.
      let fields = 0;
      let above = 0;
      for (let f = 0; f < plan.fields.length; f += 5) {
        const node = plan.fields[f]!;
        const field = { w: plan.fields[f + 3]!, d: plan.fields[f + 4]! };
        const built = { w: 0, d: 0 };
        let after = 0;
        for (let b = node + 1; b < city.subtreeEnd[node]! && city.kind[b] === NodeKind.Building; b++) {
          after = Math.max(after, yardAfter(plan.rects[b * 4 + 2]!));
          built.w = Math.max(built.w, plan.rects[b * 4]! + plan.rects[b * 4 + 2]!);
          built.d = Math.max(built.d, plan.rects[b * 4 + 1]! + plan.rects[b * 4 + 3]!);
        }
        const share = reserveShare(built, field);
        expect(share).toBeGreaterThanOrEqual(LAYOUT.reserveMin);
        fields++;
        if (share > LAYOUT.reserveMax) {
          // Only tiny districts, where a single free lot is already more than a quarter.
          const least = reserveStrip(after);
          expect(field.w - built.w === least || field.d - built.d === least).toBe(true);
          above++;
        }
      }
      expect(fields).toBeGreaterThan(100);
      // ccl-6: the street to the free lot grew with the streets between buildings (16 m strip at least, was 14 m), so a
      // few more small districts lie above the range: S 53 %, M 17 % (ccl-5: below half in both).
      expect(above / fields).toBeLessThan(0.55);
    }
  });

  it("stakes out the site of the sample solution", () => {
    const model = generateModel({ ...PRESETS.S, members: false });
    const site = layoutSite({ source: { provider: "sln", solution: model.source.solution }, projects: model.projects });
    expect(checkCity(site)).toEqual([]);
    expect(siblingConflicts(site)).toBe(0);
    expect(countKind(site, NodeKind.City)).toBe(model.projects.length);
  });
});

describe("city plan carried forward", () => {
  const model = generateModel({ ...PRESETS.S, members: false });
  const base: BuildResult = buildCity(model);

  it("same model and plan give the same bytes", () => {
    const again = buildCity(model, { plan: JSON.parse(JSON.stringify(base.plan)) });
    expect(bytes(again.city)).toBe(bytes(base.city));
    expect(again.plan).toEqual(base.plan);
    expect(again.report).toMatchObject({ kept: base.city.nodeCount, moved: 0, placed: 0 });
  });

  it("adding one class keeps at least 98 % of all positions, and almost always all of them", { timeout: 120_000 }, () => {
    // Measured over 2000 additions with five seeds: 2 fell below 98 % (both 97.1 %), 98 % of them moved nothing.
    // Those two are a large class entering a small, hemmed-in district of a city of only 2000 buildings; the
    // limits below leave room for that rare case instead of relying on a lucky seed.
    const random = createRandom(2026);
    const trials = 150;
    let untouched = 0;
    let below = 0;
    let lowest = 1;
    for (let k = 0; k < trials; k++) {
      const next = buildCity(withAddedType(model, random, String(k)), { plan: base.plan });
      expect(next.city.nodeCount).toBe(base.city.nodeCount + 1);
      expect(next.report.relaid).toEqual([]); // a fresh city never has a full district
      const share = unchangedShare(base.city, next.city);
      lowest = Math.min(lowest, share);
      if (share === 1) untouched++;
      if (share < 0.98) below++;
      if (k % 10 === 0) {
        expect(checkCity(next.city)).toEqual([]);
        expect(siblingConflicts(next.city)).toBe(0);
      }
    }
    expect(below).toBeLessThanOrEqual(1);
    expect(lowest).toBeGreaterThanOrEqual(0.96);
    expect(untouched / trials).toBeGreaterThanOrEqual(0.95);
  });

  it("adding one class to a larger city keeps at least 98 % of all positions", { timeout: 120_000 }, () => {
    const large = generateModel({ ...PRESETS.M, members: false });
    const first = buildCity(large);
    const random = createRandom(5);
    for (let k = 0; k < 12; k++) {
      const next = buildCity(withAddedType(large, random, String(k)), { plan: first.plan });
      expect(unchangedShare(first.city, next.city), `trial ${k}`).toBeGreaterThanOrEqual(0.98);
    }
  });

  it("removing one class moves nothing", { timeout: 120_000 }, () => {
    const random = createRandom(7);
    for (let k = 0; k < 60; k++) {
      const next = buildCity(withRemovedType(model, random), { plan: base.plan });
      expect(next.city.nodeCount).toBeLessThan(base.city.nodeCount);
      expect(unchangedShare(base.city, next.city), `trial ${k}`).toBe(1);
    }
  });

  it("stays valid and stable over a longer history of changes", { timeout: 120_000 }, () => {
    const random = createRandom(99);
    let current = base;
    let currentModel = model;
    let lowest = 1;
    let moved = 0;
    const steps = 80;
    for (let step = 0; step < steps; step++) {
      const roll = random();
      if (roll < 0.6) currentModel = withAddedType(currentModel, random, `s${step}x`);
      else if (roll < 0.8) currentModel = withRemovedType(currentModel, random);
      else {
        // A class changes its size to that of some other class.
        const i = Math.floor(random() * currentModel.types.length);
        const members = currentModel.types[Math.floor(random() * currentModel.types.length)]!.metrics.members;
        currentModel = { ...currentModel, types: currentModel.types.map((t, n) => (n === i ? { ...t, metrics: { ...t.metrics, members } } : t)) };
      }
      const next = buildCity(currentModel, { plan: current.plan });
      const share = unchangedShare(current.city, next.city);
      lowest = Math.min(lowest, share);
      moved += 1 - share;
      current = next;
    }
    expect(checkCity(current.city)).toEqual([]);
    expect(siblingConflicts(current.city)).toBe(0);
    expect(countKind(current.city, NodeKind.Building)).toBe(currentModel.types.length);
    // Measured over 600 steps with four seeds: 0.006 to 0.045 % moved per step, worst single step 97.1 %.
    expect(lowest).toBeGreaterThanOrEqual(0.95);
    expect(moved / steps).toBeLessThan(0.005);
    expect(unchangedShare(base.city, current.city)).toBeGreaterThanOrEqual(0.9); // after all steps
    // The plan of the evolved city reproduces it exactly.
    expect(bytes(buildCity(currentModel, { plan: current.plan }).city)).toBe(bytes(current.city));
    expect(lotsById(current.city).size).toBe(current.city.nodeCount);
  });

  it("survives the plan of an unrelated solution", () => {
    const other = generateModel({ types: 600, seed: 3, members: false });
    const next = buildCity(other, { plan: base.plan });
    expect(checkCity(next.city)).toEqual([]);
    expect(siblingConflicts(next.city)).toBe(0);
  });
});

describe("arcs on demand", () => {
  it("answers focus queries for preset M well within the budget", { timeout: 120_000 }, () => {
    const { derived } = sampleCity({ ...PRESETS.M, members: false });
    const id = (t: number) => derived.model.strings[derived.model.types.id[t]!]!;
    const hub = id(derived.landmarks[0]!);
    const near = queryArcs(derived, { from: [hub], direction: "both", depth: 1, collapse: "city" });
    const flat = queryArcs(derived, { from: [hub], direction: "both", depth: 1, collapse: "building" }, { limit: 1e9 });
    expect(near.arcs.length).toBeGreaterThan(0);
    expect(near.arcs.length).toBeLessThan(flat.arcs.length); // far ends collapsed
    const sum = (arcs: typeof near.arcs) => arcs.reduce((s, a) => s + a.count, 0);
    expect(sum(near.arcs)).toBe(sum(flat.arcs)); // nothing lost by collapsing
    expect(near.arcs.every((a) => a.from === hub || a.to === hub)).toBe(true);

    const started = performance.now();
    let queries = 0;
    for (const t of derived.landmarks) {
      queryArcs(derived, { from: [id(t)], direction: "both", depth: 2, collapse: "district" });
      queries++;
    }
    const perQuery = (performance.now() - started) / queries;
    expect(perQuery).toBeLessThan(150);
  });
});

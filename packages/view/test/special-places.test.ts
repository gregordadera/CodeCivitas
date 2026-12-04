import { describe, expect, it } from "vitest";
import {
  buildCity,
  Flag,
  NodeKind,
  SPECIAL_KINDS,
  SPECIAL_TEXT,
  specialPlaces,
  specialSign,
  type CityPackage,
} from "@codecivitas/core";
import { generateModel, PRESETS, type PresetName } from "../../sample/src/generator.js";
import { setLocale, withLocale } from "../src/i18n/i18n.js";
import { DecorKind, greensOf, type Greens } from "../src/render/greens.js";
import { scatterFurniture } from "../src/render/park-furniture.js";
import { ParkStyle } from "../src/render/park-kinds.js";
import type { Ray } from "../src/render/math.js";
import { scatterTrees } from "../src/render/scatter.js";
import {
  drawSpecialPlaces,
  SPECIAL_DOT_PX,
  SPECIAL_SWATCH,
  specialMarks,
  type SpecialMarkPaint,
} from "../src/render/special-marks.js";
import {
  LIGHTHOUSE_LAMP,
  MODEL_SIZES,
  SpecialBuild,
  type SpecialMesh,
  type SpecialModel,
} from "../src/render/special-models.js";
import {
  BEAM,
  buildSpecialScene,
  CAP_FLOOR,
  landmarkHeight,
  largestMeadow,
  MIN_FULL,
  MOLE,
  pickSpecial,
  specialAt,
  specialSceneOf,
  specialSites,
  treeGreens,
} from "../src/render/special-places.js";
import { nightTone, townRgb } from "../src/render/town-colors.js";
import { NodeState } from "../src/render/types.js";
import { landCard, landHover } from "../src/ui/land-text.js";
import { cityKey } from "../src/ui/panels.js";
import { specialCard, specialColor, specialKey, specialSignL, specialWord } from "../src/ui/special-text.js";

/** The sample city with the four projects that bring special places. */
const special = (preset: PresetName, seed = 7): CityPackage => buildCity(generateModel({ ...PRESETS[preset], seed, members: false, special: true })).city;

const TINY = special("tiny");
const S = special("S");
/** The same city without them: three contract projects nearly everybody uses, none clearly ahead. */
const S_PLAIN = buildCity(generateModel({ ...PRESETS.S, seed: 7, members: false })).city;
const kindsOf = (city: CityPackage) => specialSceneOf(city).sites.map((s) => s.place.kind);
const siteOf = (city: CityPackage, kind: string) => specialSceneOf(city).sites.find((s) => s.place.kind === kind)!;

/** The greens with one meadow made smaller around its middle. */
function shrunk(greens: Greens, k: number, w: number, d: number): Greens {
  const rect = new Float32Array(greens.rect);
  rect[k * 4] = rect[k * 4]! + (rect[k * 4 + 2]! - w) / 2;
  rect[k * 4 + 1] = rect[k * 4 + 1]! + (rect[k * 4 + 3]! - d) / 2;
  rect[k * 4 + 2] = w;
  rect[k * 4 + 3] = d;
  return { ...greens, rect };
}

/** Lowest and highest point of the vertices of one site in a mesh, and its box on the ground. */
function extent(mesh: SpecialMesh, site: number) {
  const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity, vertices: 0 };
  for (let v = 0; v < mesh.position.length / 3; v++) {
    if (mesh.look[v * 2 + 1] !== site) continue;
    box.vertices++;
    box.minX = Math.min(box.minX, mesh.position[v * 3]!);
    box.maxX = Math.max(box.maxX, mesh.position[v * 3]!);
    box.minY = Math.min(box.minY, mesh.position[v * 3 + 1]!);
    box.maxY = Math.max(box.maxY, mesh.position[v * 3 + 1]!);
    box.minZ = Math.min(box.minZ, mesh.position[v * 3 + 2]!);
    box.maxZ = Math.max(box.maxZ, mesh.position[v * 3 + 2]!);
  }
  return box;
}

describe("special places: where they stand", () => {
  it("shows every kind in the sample cities, and no market where no project is clearly ahead", () => {
    expect(kindsOf(TINY)).toEqual(["market", "sportsField", "university", "circus", "lighthouse"]);
    expect(kindsOf(S)).toEqual(["market", "sportsField", "university", "circus", "lighthouse"]);
    expect(kindsOf(S_PLAIN)).toEqual(["lighthouse"]);
    // The sites follow the places of core, one by one.
    specialSceneOf(TINY).sites.forEach((s) => expect(specialPlaces(TINY)[s.index]).toEqual(s.place));
  });

  it("puts a place on the largest meadow of its city, in its middle, its long side along the meadow", () => {
    for (const city of [TINY, S]) {
      const greens = greensOf(city);
      for (const s of specialSceneOf(city).sites) {
        if (s.owner < 0) continue;
        expect(s.owner).toBe(s.place.node);
        const k = largestMeadow(greens, s.owner);
        expect(greens.kind[k]).toBe(DecorKind.Meadow);
        const [x, z, w, d] = [greens.rect[k * 4]!, greens.rect[k * 4 + 1]!, greens.rect[k * 4 + 2]!, greens.rect[k * 4 + 3]!];
        for (let g = 0; g < greens.count; g++) {
          if (greens.kind[g] === DecorKind.Meadow && greens.owner[g] === s.owner) expect(greens.rect[g * 4 + 2]! * greens.rect[g * 4 + 3]!).toBeLessThanOrEqual(w * d);
        }
        expect(s.cx).toBeCloseTo(x + w / 2, 4);
        expect(s.cz).toBeCloseTo(z + d / 2, 4);
        expect(s.axis).toBe(w >= d ? 0 : 1);
        // Inside the meadow, with a free strip around it.
        expect(s.x0).toBeGreaterThanOrEqual(x + 1.19);
        expect(s.z0).toBeGreaterThanOrEqual(z + 1.19);
        expect(s.x1).toBeLessThanOrEqual(x + w - 1.19);
        expect(s.z1).toBeLessThanOrEqual(z + d - 1.19);
      }
    }
  });

  it("moves nothing: the package and its green are the same with and without the places", () => {
    const before = JSON.stringify([...greensOf(S).rect]);
    const lots = JSON.stringify([...S.lot]);
    buildSpecialScene(S);
    treeGreens(S);
    expect(JSON.stringify([...greensOf(S).rect])).toBe(before);
    expect(JSON.stringify([...S.lot])).toBe(lots);
  });

  it("is never larger than its own size and never higher than the tallest landmark", () => {
    for (const city of [TINY, S, special("M")]) {
      const cap = Math.max(CAP_FLOOR, landmarkHeight(city));
      for (const s of specialSceneOf(city).sites) {
        expect(s.scale).toBeLessThanOrEqual(1);
        expect(s.height).toBeLessThanOrEqual(cap + 1e-6);
      }
    }
    // The landmarks of the small city are lower than a storey: its places stand one storey high, the lighthouse too,
    // far smaller than the tower of the large city.
    expect(landmarkHeight(TINY)).toBeLessThan(CAP_FLOOR);
    for (const s of specialSceneOf(TINY).sites) expect(s.height).toBeLessThanOrEqual(CAP_FLOOR + 1e-6);
    expect(siteOf(TINY, "lighthouse").height).toBeCloseTo(CAP_FLOOR, 4);
    expect(landmarkHeight(S)).toBeGreaterThan(MODEL_SIZES.lighthouse.height);
    expect(siteOf(S, "lighthouse").scale).toBe(1);
    expect(siteOf(S, "lighthouse").height).toBe(MODEL_SIZES.lighthouse.height);
  });

  it("reads the tallest landmark, or the tallest building of a land without landmarks", () => {
    let landmark = 0;
    let any = 0;
    for (let i = 0; i < S.nodeCount; i++) {
      if (S.kind[i] !== NodeKind.Building) continue;
      any = Math.max(any, S.height[i]!);
      if (S.flags[i]! & Flag.Landmark) landmark = Math.max(landmark, S.height[i]!);
    }
    expect(landmarkHeight(S)).toBe(landmark);
    const plain: CityPackage = { ...S, flags: new Uint8Array(S.flags.length) as CityPackage["flags"] };
    expect(landmarkHeight(plain)).toBe(any);
  });

  it("takes the smallest form where the full one does not fit, and none where even that does not", () => {
    const greens = greensOf(S);
    const sports = siteOf(S, "sportsField");
    expect(sports.small).toBe(false);
    expect(sports.scale).toBeGreaterThanOrEqual(MIN_FULL);
    const k = largestMeadow(greens, sports.owner);
    // A meadow of 24 × 16 m: the track does not fit, the pitch does.
    const tight = specialSites(S, shrunk(greens, k, 24, 16)).find((s) => s.place.kind === "sportsField");
    // Another meadow of the city may be the largest now; the place still belongs to the same city.
    expect(tight?.owner).toBe(sports.owner);
    const only = { ...greens, kind: greens.kind.map((kind, g) => (greens.owner[g] === sports.owner && g !== k && kind === DecorKind.Meadow ? DecorKind.Park : kind)) as Greens["kind"] };
    const small = specialSites(S, shrunk(only, k, 24, 16)).find((s) => s.place.kind === "sportsField")!;
    expect(small.small).toBe(true);
    expect(small.height).toBeLessThanOrEqual(MODEL_SIZES.sportsField.smallHeight);
    expect(small.x1 - small.x0).toBeLessThanOrEqual(24 - 2.39);
    expect(small.z1 - small.z0).toBeLessThanOrEqual(16 - 2.39);
    // 7 × 5 m: nothing fits; the other places stay.
    const none = specialSites(S, shrunk(only, k, 7, 5));
    expect(none.map((s) => s.place.kind)).toEqual(["market", "university", "circus", "lighthouse"]);
    // A city without a meadow shows no place.
    const noMeadow = { ...greens, kind: greens.kind.map((kind, g) => (greens.owner[g] === sports.owner && kind === DecorKind.Meadow ? DecorKind.Park : kind)) as Greens["kind"] };
    expect(specialSites(S, noMeadow).map((s) => s.place.kind)).toEqual(["market", "university", "circus", "lighthouse"]);
  });

  it("stands the lighthouse in the sea off the quay, in line with the lot of its package", () => {
    for (const city of [TINY, S]) {
      const s = siteOf(city, "lighthouse");
      const h = city.abroad!.harbour!;
      const p = city.abroad!.packages[s.place.package!]!;
      expect(s.owner).toBe(-1);
      expect(s.cz).toBeCloseTo(h.z + h.d + MOLE.length * s.scale, 4);
      expect(s.z0).toBeGreaterThan(h.z + h.d);
      expect(s.cx).toBeGreaterThanOrEqual(h.x);
      expect(s.cx).toBeLessThanOrEqual(h.x + h.w);
      if (p.x + p.w / 2 >= h.x + 6 && p.x + p.w / 2 <= h.x + h.w - 6) expect(s.cx).toBeCloseTo(p.x + p.w / 2, 4);
    }
  });

  it("shows nothing for a package without the column of project kinds", () => {
    const { projectKind: _, ...older } = S;
    expect(buildSpecialScene(older as CityPackage).sites).toEqual([]);
    expect(buildSpecialScene(older as CityPackage).bounds).toBeNull();
    expect(specialKey(older as CityPackage)).toEqual([]);
    expect(drawSpecialPlaces(older as CityPackage, { dusk: false, states: null }, { scale: 1, toMap: (x, z) => [x, z] }, () => {})).toBe(0);
  });
});

describe("special places: the models", () => {
  it("keeps every model inside the ground and the height its size promises", () => {
    for (const model of Object.keys(MODEL_SIZES) as SpecialModel[]) {
      for (const small of [false, true]) {
        const build = new SpecialBuild();
        build.add(model, small, { cx: 0, cz: 0, axis: 0, scale: 1, site: 0 });
        const { flat, solid } = build.finish();
        const size = MODEL_SIZES[model];
        const [lu, lv] = small ? size.small : size.full;
        const height = small ? size.smallHeight : size.height;
        const label = `${model}${small ? " (small)" : ""}`;
        for (const mesh of [flat, solid]) {
          const box = extent(mesh, 0);
          expect(box.vertices, label).toBeGreaterThan(0);
          expect(box.minX, label).toBeGreaterThanOrEqual(-lu / 2 - 1e-6);
          expect(box.maxX, label).toBeLessThanOrEqual(lu / 2 + 1e-6);
          expect(box.minZ, label).toBeGreaterThanOrEqual(-lv / 2 - 1e-6);
          expect(box.maxZ, label).toBeLessThanOrEqual(lv / 2 + 1e-6);
          expect(box.minY, label).toBeGreaterThanOrEqual(0);
          expect(box.maxY, label).toBeLessThanOrEqual(height + 1e-6);
        }
        // What stands reaches the height the placement reckons with.
        expect(extent(solid, 0).maxY, label).toBeCloseTo(height, 1);
        expect(extent(flat, 0).maxY, label).toBe(0);
      }
    }
  });

  it("turns and scales a model with its frame", () => {
    const along = new SpecialBuild();
    along.add("market", false, { cx: 100, cz: 50, axis: 0, scale: 0.5, site: 3 });
    const across = new SpecialBuild();
    across.add("market", false, { cx: 100, cz: 50, axis: 1, scale: 0.5, site: 3 });
    const a = extent(along.finish().flat, 3);
    const b = extent(across.finish().flat, 3);
    expect(a.maxX - a.minX).toBeCloseTo(b.maxZ - b.minZ, 4);
    expect(a.maxZ - a.minZ).toBeCloseTo(b.maxX - b.minX, 4);
    expect(a.maxX - a.minX).toBeLessThanOrEqual(MODEL_SIZES.market.full[0] * 0.5);
    expect((a.minX + a.maxX) / 2).toBeCloseTo(100, 4);
    expect((a.minZ + a.maxZ) / 2).toBeCloseTo(50, 4);
  });

  it("puts the plain form first, and it is enough to tell the place", () => {
    const scene = specialSceneOf(TINY);
    for (const mesh of [scene.flat, scene.solid]) {
      expect(mesh.plain % 3).toBe(0);
      expect(mesh.plain).toBeGreaterThan(0);
      expect(mesh.plain).toBeLessThan(mesh.index.length);
      expect(mesh.index.length % 3).toBe(0);
      expect(Math.max(...mesh.index)).toBeLessThan(mesh.position.length / 3);
      expect(mesh.color.length).toBe(mesh.position.length);
      expect(mesh.look.length).toBe((mesh.position.length / 3) * 2);
    }
    // Every place has ground paint and something standing in its plain form.
    scene.sites.forEach((_, site) => {
      for (const mesh of [scene.flat, scene.solid]) {
        const plain = new Set<number>();
        for (let i = 0; i < mesh.plain; i++) plain.add(mesh.look[mesh.index[i]! * 2 + 1]!);
        expect(plain.has(site)).toBe(true);
      }
    });
    // The whole layer stays small: a few thousand triangles for all places of a city.
    expect((scene.flat.index.length + scene.solid.index.length) / 3).toBeLessThan(4000);
  });

  it("lights only lamps, the pitch and the lamp room: no window of a special place is lit", () => {
    const scene = specialSceneOf(TINY);
    const lit = (mesh: SpecialMesh, site: number) => {
      let n = 0;
      for (let v = 0; v < mesh.look.length / 2; v++) if (mesh.look[v * 2 + 1] === site && mesh.look[v * 2]! > 0) n++;
      return n;
    };
    scene.sites.forEach((s, site) => {
      // Only the pitch under its floodlights is lit ground.
      expect(lit(scene.flat, site) > 0, s.place.kind).toBe(s.place.kind === "sportsField");
      expect(lit(scene.solid, site), s.place.kind).toBeGreaterThan(0);
      expect(lit(scene.solid, site), s.place.kind).toBeLessThan(extent(scene.solid, site).vertices / 3);
    });
  });

  it("sends the light of the lighthouse out over the sea, from its lamp room", () => {
    const scene = specialSceneOf(S);
    const s = siteOf(S, "lighthouse");
    expect(scene.beams).toHaveLength(2);
    for (const b of scene.beams) {
      expect([b.x, b.z]).toEqual([s.cx, s.cz]);
      expect(b.y).toBeCloseTo(LIGHTHOUSE_LAMP * s.scale, 6);
      expect(Math.hypot(b.dx, b.dz)).toBeCloseTo(1, 6);
      // Away from the land, never back over the quay.
      expect(b.dz).toBeGreaterThan(0);
      expect(b.length).toBe(BEAM.length * s.scale);
    }
    expect(scene.beams[0]!.dx).toBe(-scene.beams[1]!.dx);
    expect(LIGHTHOUSE_LAMP).toBeLessThan(MODEL_SIZES.lighthouse.height);
    // The box for the frustum test holds the places and the beams.
    const bounds = scene.bounds!;
    for (const site of scene.sites) {
      expect(bounds.minX).toBeLessThanOrEqual(site.x0);
      expect(bounds.maxX).toBeGreaterThanOrEqual(site.x1);
      expect(bounds.minZ).toBeLessThanOrEqual(site.z0);
      expect(bounds.maxZ).toBeGreaterThanOrEqual(site.z1);
      expect(bounds.height).toBeGreaterThanOrEqual(site.height);
    }
    for (const b of scene.beams) {
      expect(bounds.minX).toBeLessThanOrEqual(b.x + b.dx * b.length - BEAM.spread);
      expect(bounds.maxX).toBeGreaterThanOrEqual(b.x + b.dx * b.length + BEAM.spread);
      expect(bounds.maxZ).toBeGreaterThanOrEqual(b.z + b.dz * b.length + BEAM.spread);
    }
    // The mole joins the quay and the head the tower stands on.
    const h = S.abroad!.harbour!;
    const mole = extent(scene.flat, scene.sites.indexOf(s));
    expect(mole.minZ).toBeLessThan(h.z + h.d);
  });
});

describe("special places: trees, pointer, maps", () => {
  it("keeps the meadow of a place free of trees and every other meadow as it was", () => {
    for (const city of [TINY, S]) {
      const greens = greensOf(city);
      const free = treeGreens(city, greens);
      const sites = specialSceneOf(city).sites.filter((s) => s.owner >= 0);
      const taken = new Set(sites.map((s) => largestMeadow(greens, s.owner)));
      expect(free.count).toBe(greens.count);
      for (let g = 0; g < greens.count; g++) {
        if (taken.has(g)) expect([free.rect[g * 4 + 2], free.rect[g * 4 + 3]]).toEqual([0, 0]);
        else expect([...free.rect.subarray(g * 4, g * 4 + 4)]).toEqual([...greens.rect.subarray(g * 4, g * 4 + 4)]);
      }
      const trees = scatterTrees(city, free);
      for (let t = 0; t < trees.count; t++) {
        const [x, z] = [trees.place[t * 4]!, trees.place[t * 4 + 1]!];
        for (const s of sites) expect(x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1, `tree ${t} on the ${s.place.kind}`).toBe(false);
      }
      // Trees elsewhere are the trees the city had: those of the cities without a place are untouched.
      const owners = new Set(sites.map((s) => s.owner));
      const elsewhere = (all: ReturnType<typeof scatterTrees>) => {
        const out: number[] = [];
        for (let t = 0; t < all.count; t++) if (!owners.has(all.owner[t]!)) out.push(all.place[t * 4]!, all.place[t * 4 + 1]!);
        return out;
      };
      expect(elsewhere(trees)).toEqual(elsewhere(scatterTrees(city, greens)));
    }
    // A city without special places (a package without the column) gets its green back as it is.
    const { projectKind: _kinds, ...plain } = TINY;
    expect(specialSceneOf(plain).sites).toEqual([]);
    expect(treeGreens(plain)).toBe(greensOf(plain));
  });

  it("is no park: the meadow of a place has no kind of park and no furniture, the city park is the next green", () => {
    for (const city of [TINY, S]) {
      const greens = greensOf(city);
      const sites = specialSceneOf(city).sites.filter((s) => s.owner >= 0);
      expect(sites.length).toBeGreaterThanOrEqual(4);
      const furniture = scatterFurniture(city, treeGreens(city, greens));
      for (const s of sites) {
        const k = largestMeadow(greens, s.owner);
        expect(greens.style[k], s.place.kind).toBe(ParkStyle.Plain);
        // No bench, lamp or pond on the whole meadow, not only under the model.
        const [x, z, w, d] = [greens.rect[k * 4]!, greens.rect[k * 4 + 1]!, greens.rect[k * 4 + 2]!, greens.rect[k * 4 + 3]!];
        for (let f = 0; f < furniture.count; f++) {
          const [fx, fz] = [furniture.place[f * 4]!, furniture.place[f * 4 + 1]!];
          expect(fx >= x && fx <= x + w && fz >= z && fz <= z + d, `furniture ${f} on the ${s.place.kind}`).toBe(false);
        }
      }
      // Every other green keeps what stands on it.
      const owners = new Set(sites.map((s) => s.owner));
      const elsewhere = (all: ReturnType<typeof scatterFurniture>) => {
        const out: number[] = [];
        for (let f = 0; f < all.count; f++) if (!owners.has(all.owner[f]!)) out.push(all.place[f * 4]!, all.place[f * 4 + 1]!);
        return out;
      };
      expect(elsewhere(furniture)).toEqual(elsewhere(scatterFurniture(city, greens)));
    }
    // In the sample city a city with a place still has a city park where it has another green large enough; and
    // without the places the largest meadow of such a city would have been that park.
    const greens = greensOf(S);
    const plain = greensOf({ ...S, projectKind: undefined } as CityPackage);
    // The green is the same land with and without the places. Only a car park divides it differently: it never cuts
    // the meadow of a place. Beside the market it lies on top of the end of that meadow, which stays whole; a city
    // with any other place has a car park only without its place.
    const hosts = new Set(specialSceneOf(S).sites.filter((s) => s.owner >= 0).map((s) => s.owner));
    const market = specialSceneOf(S).sites.find((s) => s.place.kind === "market")!.owner;
    const land = (g: typeof greens, host: boolean): { rects: number[]; area: Map<number, number> } => {
      const rects: number[] = [];
      const area = new Map<number, number>();
      const onTop = new Set((g.carParks ?? []).filter((p) => p.host !== undefined).map((p) => p.rect));
      for (let r = 0; r < g.count; r++) {
        if (hosts.has(g.owner[r]!) !== host || onTop.has(r)) continue;
        rects.push(g.rect[r * 4]!, g.rect[r * 4 + 1]!, g.rect[r * 4 + 2]!, g.rect[r * 4 + 3]!);
        area.set(g.owner[r]!, (area.get(g.owner[r]!) ?? 0) + g.rect[r * 4 + 2]! * g.rect[r * 4 + 3]!);
      }
      return { rects, area };
    };
    expect(land(plain, false).rects).toEqual(land(greens, false).rects);
    for (const [owner, area] of land(greens, true).area) expect(land(plain, true).area.get(owner), `green of city ${owner}`).toBeCloseTo(area, 3);
    for (const p of greens.carParks ?? []) expect(hosts.has(p.node)).toBe(p.host !== undefined);
    expect((greens.carParks ?? []).filter((p) => hosts.has(p.node)).map((p) => p.node)).toEqual([market]);
    expect((plain.carParks ?? []).some((p) => hosts.has(p.node))).toBe(true);
    expect((plain.carParks ?? []).every((p) => p.host === undefined)).toBe(true);
    let moved = 0;
    for (const s of specialSceneOf(S).sites) {
      if (s.owner < 0) continue;
      const k = largestMeadow(greens, s.owner);
      if (plain.style[k] !== ParkStyle.CityPark) continue;
      moved++;
      expect(greens.style[k]).toBe(ParkStyle.Plain);
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("is met by the pointer: what stands as a box of its height, else its ground", () => {
    const sites = specialSceneOf(S).sites;
    const circus = sites.findIndex((s) => s.place.kind === "circus");
    const c = sites[circus]!;
    const down = (x: number, z: number): Ray => ({ ox: x, oy: 200, oz: z, dx: 0, dy: -1, dz: 0 });
    const hit = pickSpecial(sites, down(c.cx, c.cz))!;
    expect(hit.site).toBe(circus);
    expect(hit.t).toBeCloseTo(200 - c.height, 4);
    expect(pickSpecial(sites, down(c.x0 - 2, c.cz))).toBeNull();
    // From the side, level: the box of the place, before its ground.
    const level = pickSpecial(sites, { ox: c.x0 - 30, oy: c.height / 2, oz: c.cz, dx: 1, dy: 0, dz: 0 })!;
    expect(level.site).toBe(circus);
    expect(level.t).toBeCloseTo(30, 4);
    expect(pickSpecial(sites, { ox: c.x0 - 30, oy: c.height + 5, oz: c.cz, dx: 1, dy: 0, dz: 0 })).toBeNull();
    expect(specialAt(sites, c.cx, c.cz)).toBe(circus);
    expect(specialAt(sites, c.x1 + 1, c.cz)).toBe(-1);
    expect(pickSpecial([], down(c.cx, c.cz))).toBeNull();
  });

  it("draws a small sign of each place on a map from above, inside its ground", () => {
    const sites = specialSceneOf(TINY).sites;
    const marks = specialMarks(TINY);
    sites.forEach((s, k) => {
      const own = marks.filter((m) => m.site === k);
      expect(own.length, s.place.kind).toBeGreaterThanOrEqual(2);
      for (const m of own) {
        expect(m.color).toMatch(/^#[0-9a-f]{6}$/);
        expect(m.w).toBeGreaterThan(0);
        expect(m.d).toBeGreaterThan(0);
        // The mole of the lighthouse runs from the quay to the tower; everything else lies on the ground of the place.
        if (s.place.kind === "lighthouse" && m === own[0]) continue;
        expect(m.x).toBeGreaterThanOrEqual(s.x0 - 1e-4);
        expect(m.z).toBeGreaterThanOrEqual(s.z0 - 1e-4);
        expect(m.x + m.w).toBeLessThanOrEqual(s.x1 + 1e-4);
        expect(m.z + m.d).toBeLessThanOrEqual(s.z1 + 1e-4);
      }
      // The colour a kind is told by is part of its sign.
      expect(own.map((m) => m.color)).toContain(SPECIAL_SWATCH[s.place.kind]);
    });
  });

  it("paints the sign large, one square where the place is only a few pixels, and nothing for a dimmed city", () => {
    const sites = specialSceneOf(TINY).sites;
    const day: SpecialMarkPaint = { dusk: false, states: null };
    const paint = (p: SpecialMarkPaint, scale: number) => {
      const out: { x: number; y: number; w: number; h: number; color: string }[] = [];
      const n = drawSpecialPlaces(TINY, p, { scale, toMap: (x, z) => [x * scale, z * scale] }, (x, y, w, h, color) => out.push({ x, y, w, h, color }));
      expect(n).toBe(out.length);
      return out;
    };
    // Close: every rectangle of every sign, in order.
    const close = paint(day, 16);
    expect(close).toHaveLength(specialMarks(TINY).length);
    expect(close[0]!.color).toBe(`rgb(${townRgb(specialMarks(TINY)[0]!.color).join(",")})`);
    // Far: one square per place, in the colour of its kind, around its middle.
    const far = paint(day, 0.05);
    expect(far).toHaveLength(sites.length);
    far.forEach((r, k) => {
      const s = sites[k]!;
      expect([r.w, r.h]).toEqual([SPECIAL_DOT_PX, SPECIAL_DOT_PX]);
      expect(r.x + r.w / 2).toBeCloseTo(s.cx * 0.05, 6);
      expect(r.y + r.h / 2).toBeCloseTo(s.cz * 0.05, 6);
      expect(r.color).toBe(`rgb(${townRgb(SPECIAL_SWATCH[s.place.kind]).join(",")})`);
    });
    // Night grades the colours like the buildings; dusk steps back into the dark.
    const night = paint({ dusk: false, night: true, states: null }, 0.05);
    expect(night[0]!.color).toBe(`rgb(${nightTone(townRgb(SPECIAL_SWATCH[sites[0]!.place.kind])).join(",")})`);
    const sum = (css: string) => css.match(/\d+/g)!.reduce((a, b) => a + Number(b), 0);
    const dusk = paint({ dusk: true, states: null }, 0.05);
    const deep = paint({ dusk: true, night: true, states: null }, 0.05);
    far.forEach((r, k) => {
      expect(sum(dusk[k]!.color)).toBeLessThan(sum(r.color) / 3);
      expect(sum(deep[k]!.color)).toBeLessThan(sum(dusk[k]!.color));
    });
    // A lens dims the city of the circus: its sign is gone, the lighthouse (no city) stays.
    const states = new Uint8Array(TINY.nodeCount);
    states[siteOf(TINY, "circus").owner] = NodeState.Dimmed;
    states[siteOf(TINY, "market").owner] = NodeState.Hidden;
    const some = paint({ dusk: false, states }, 0.05);
    expect(some).toHaveLength(sites.length - 2);
    const partial = paint({ dusk: false, states }, 16);
    expect(partial).toHaveLength(specialMarks(TINY).filter((m) => !["circus", "market"].includes(sites[m.site]!.place.kind)).length);
    // Building land has no special places.
    expect(drawSpecialPlaces({ ...TINY, stage: "preview" } as CityPackage, day, { scale: 4, toMap: (x, z) => [x, z] }, () => {})).toBe(0);
  });
});

describe("special places: sign, card and key", () => {
  it("says in English what core says", () => {
    withLocale("en", () => {
      specialPlaces(TINY).forEach((place, index) => {
        expect(specialSignL(TINY, index)).toBe(specialSign(TINY, place));
        expect(specialWord(place.kind)).toBe(SPECIAL_TEXT[place.kind].word);
      });
      const key = specialKey(TINY)[0]!;
      for (const entry of key.entries) {
        const kind = SPECIAL_KINDS.find((k) => SPECIAL_TEXT[k].word === entry.word)!;
        expect(entry.look).toBe(SPECIAL_TEXT[kind].look);
      }
      expect(specialSignL(TINY, 99)).toBeNull();
      expect(specialCard(TINY, 99)).toBeNull();
    });
  });

  it("names the reason under the pointer, in both languages", () => {
    const index = (kind: string) => specialPlaces(TINY).findIndex((p) => p.kind === kind);
    withLocale("en", () => {
      expect(landHover(TINY, { kind: "special", index: index("circus") })).toBe("circus: Sample.Demo is a sample or demo project");
      expect(landHover(TINY, { kind: "special", index: index("market") })).toBe("market: 7 projects depend on Sample.SharedKernel, more than on any other");
      expect(landHover(TINY, { kind: "special", index: index("lighthouse") })).toBe("lighthouse: 2 projects use FluentAssertions, more than any other package");
    });
    withLocale("de", () => {
      expect(landHover(TINY, { kind: "special", index: index("circus") })).toBe("Zirkus: Sample.Demo ist ein Beispiel- oder Demo-Projekt");
      expect(landHover(TINY, { kind: "special", index: index("sportsField") })).toBe("Sportplatz: Sample.Benchmarks ist ein Benchmark- oder Lasttest-Projekt");
      expect(landHover(TINY, { kind: "special", index: index("university") })).toBe("Universität: Sample.IntegrationTests ist ein Integrationstest-Projekt");
      expect(landHover(TINY, { kind: "special", index: index("market") })).toBe("Großmarkt: von Sample.SharedKernel hängen 7 Projekte ab, mehr als von jedem anderen");
      expect(landHover(TINY, { kind: "special", index: index("lighthouse") })).toBe("Leuchtturm: 2 Projekte benutzen FluentAssertions, mehr als jedes andere Paket");
    });
  });

  it("shows a card that says it is not a type, and selects the city it stands in", () => {
    const places = specialPlaces(TINY);
    withLocale("en", () => {
      const circus = places.findIndex((p) => p.kind === "circus");
      const card = landCard(TINY, { kind: "special", index: circus })!;
      expect(card).toEqual({
        title: "Circus",
        kind: "special place",
        lines: ["Sample.Demo is a sample or demo project", "not a type: it says what kind of project this city is"],
        select: [places[circus]!.node],
      });
      expect(TINY.kind[card.select[0]!]).toBe(NodeKind.City);
      // The lighthouse belongs to no city: its card selects the cities whose projects use the package.
      const lighthouse = places.findIndex((p) => p.kind === "lighthouse");
      const tower = landCard(TINY, { kind: "special", index: lighthouse })!;
      expect(tower.title).toBe("Lighthouse at the harbour");
      expect(tower.lines[1]).toMatch(/^not a type: it stands on a mole off the harbour/);
      expect(tower.select).toEqual([...TINY.abroad!.packages[places[lighthouse]!.package!]!.users]);
      expect(tower.select).toHaveLength(places[lighthouse]!.count!);
    });
    withLocale("de", () => expect(landCard(TINY, { kind: "special", index: places.findIndex((p) => p.kind === "market") })!.title).toBe("Großmarkt"));
  });

  it("adds one line per kind the city shows to its key, and none to the key of a city without", () => {
    withLocale("de", () => {
      const sections = specialKey(TINY);
      expect(sections).toHaveLength(1);
      expect(sections[0]!.title).toBe("Sonderorte");
      expect(sections[0]!.entries.map((e) => [e.word, e.count])).toEqual([
        ["Großmarkt", 1],
        ["Sportplatz", 1],
        ["Universität", 1],
        ["Zirkus", 1],
        ["Leuchtturm", 1],
      ]);
      for (const e of sections[0]!.entries) {
        expect(e.swatch).toBe("box");
        expect(e.color).toMatch(/^#[0-9a-f]{6}$/);
        expect(e.meaning.length).toBeGreaterThan(10);
        expect(e.look!.length).toBeGreaterThan(10);
      }
      // A city without a market has no line for one.
      expect(specialKey(S)[0]!.entries.map((e) => e.word)).toEqual(["Großmarkt", "Sportplatz", "Universität", "Zirkus", "Leuchtturm"]);
      expect(specialKey(S_PLAIN)[0]!.entries.map((e) => e.word)).toEqual(["Leuchtturm"]);
      // The key of the city carries the section, in the city and on the 2D map (there without the look of a model).
      const titles = (flat: boolean) => cityKey(TINY, false, false, true, flat).map((s) => s.title);
      expect(titles(false)).toContain("Sonderorte");
      expect(titles(true)).toContain("Sonderorte");
      expect(specialKey(TINY, false, true)[0]!.entries.every((e) => e.look === undefined)).toBe(true);
      // A package without the column shows no place, so its key has no such section.
      const { projectKind: _kinds, ...plain } = TINY;
      expect(specialKey(plain)).toEqual([]);
      expect(cityKey(plain, false, false, true, false).map((s) => s.title)).not.toContain("Sonderorte");
      expect(specialKey(null)).toEqual([]);
    });
  });

  it("grades the sample of the key at night like the buildings", () => {
    for (const kind of SPECIAL_KINDS) {
      expect(specialColor(kind)).toBe(SPECIAL_SWATCH[kind]);
      const [r, g, b] = nightTone(townRgb(SPECIAL_SWATCH[kind]));
      expect(specialColor(kind, true)).toBe(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
    }
    setLocale("en");
  });
});

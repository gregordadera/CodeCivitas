import { describe, expect, it } from "vitest";
import { NodeKind } from "@codecivitas/core";
import {
  CageStyle,
  coursesDone,
  CRANES_MAX,
  districtOf,
  FACADE_DEMOLITION,
  FACADE_START,
  FACADE_WAIT,
  facadeCode,
  facadeCourses,
  FALL_S,
  livesMoving,
  mergeLives,
  nextSiteChange,
  PropKind,
  RISE_S,
  SCAFFOLD_GAP,
  SITES_MAX,
  sitePicture,
  siteWork,
  STAGGER_S,
  STANDING,
  summaryOpenness,
  WORK_PAIRS_MAX,
  WORK_SITES_MAX,
  YOUNG_MS,
  type BuildingSite,
  type ConstructionSites,
} from "../src/render/construction.js";
import { gridCity, sampleCity } from "./helpers.js";

const NOW = 1_800_000_000_000;
const OLD = NOW - 10 * 60_000;

describe("siteWork and the new facade", () => {
  it("workers only at young changes; the facade goes from FACADE_START to FACADE_WAIT, complete when analysed", () => {
    expect(siteWork({ kind: "renovation", at: NOW }, NOW)).toEqual({ working: true, share: FACADE_START });
    const half = siteWork({ kind: "renovation", at: NOW - YOUNG_MS / 2 }, NOW);
    expect(half.working).toBe(true);
    expect(half.share).toBeCloseTo((FACADE_START + FACADE_WAIT) / 2, 6);
    expect(siteWork({ kind: "renovation", at: OLD }, NOW)).toEqual({ working: false, share: FACADE_WAIT });
    expect(siteWork({ kind: "renovation", at: NOW, analysed: true }, NOW)).toEqual({ working: false, share: 1 });
    expect(siteWork({ kind: "new", at: NOW - 1000 }, NOW).working).toBe(true);
  });

  it("a demolition has workers while young and no new facade", () => {
    expect(siteWork({ kind: "demolition", at: NOW }, NOW)).toEqual({ working: true, share: 0 });
    expect(siteWork({ kind: "demolition", at: OLD }, NOW)).toEqual({ working: false, share: 0 });
  });

  it("a time from the future or none counts as now, never as negative age", () => {
    expect(siteWork({ kind: "renovation", at: NOW + 60_000 }, NOW)).toEqual({ working: true, share: FACADE_START });
    expect(siteWork({ kind: "renovation", at: Number.NaN }, NOW).working).toBe(true);
  });

  it("courses: about one per storey, at least two; at least one is up from the start", () => {
    expect(facadeCourses(1)).toBe(2);
    expect(facadeCourses(16)).toBe(10);
    expect(facadeCourses(1000)).toBe(48);
    expect(coursesDone(0, 10)).toBe(1);
    expect(coursesDone(0.2, 10)).toBe(2);
    expect(coursesDone(0.8, 10)).toBe(8);
    expect(coursesDone(1, 10)).toBe(10);
  });

  it("facade codes: whole courses in percent + 1, 101 complete, 102 demolition", () => {
    expect(facadeCode({ kind: "renovation", at: NOW }, 16, NOW)).toBe(1 + 20);
    expect(facadeCode({ kind: "renovation", at: OLD }, 16, NOW)).toBe(1 + 80);
    expect(facadeCode({ kind: "renovation", at: OLD, analysed: true }, 16, NOW)).toBe(101);
    expect(facadeCode({ kind: "demolition", at: NOW }, 16, NOW)).toBe(FACADE_DEMOLITION);
    // A low building shows its first course at once.
    expect(facadeCode({ kind: "renovation", at: NOW }, 3, NOW)).toBe(1 + 50);
  });
});

describe("sitePicture", () => {
  const g = gridCity();
  const [b0, b1, b2, b3] = g.buildings[0]!;
  const sites = (buildings: BuildingSite[], districts: ConstructionSites["districts"] = []): ConstructionSites => ({ buildings, districts });

  it("nothing without sites or without a full city", () => {
    expect(sitePicture(g.city, null, NOW).cages).toEqual([]);
    const pending = { ...g.city, stage: "pending" as const };
    expect(sitePicture(pending, sites([{ node: b0!, kind: "renovation", at: NOW }]), NOW).sites).toBe(0);
  });

  it("a renovation: a scaffold around the lot, a bit wider, as high as the body and a rail", () => {
    const p = sitePicture(g.city, sites([{ node: b3!, kind: "renovation", at: OLD }]), NOW);
    expect(p.sites).toBe(1);
    expect(p.cages).toHaveLength(1);
    const c = p.cages[0]!;
    const o = b3! * 4;
    expect(c.style).toBe(CageStyle.Scaffold);
    expect(c.x).toBeCloseTo(g.city.lot[o]! - SCAFFOLD_GAP, 6);
    expect(c.w).toBeCloseTo(g.city.lot[o + 2]! + 2 * SCAFFOLD_GAP, 6);
    expect(c.height).toBeGreaterThan(0);
    expect(c.height).toBeLessThanOrEqual(g.city.height[b3!]! + 1);
    expect(p.props).toEqual([]);
    expect(p.workers).toEqual([]); // old: nobody works
    expect(p.facades).toEqual([{ node: b3, code: facadeCode({ kind: "renovation", at: OLD }, c.height - 1, NOW), slot: 0 }]);
  });

  it("a new building gets a crane, a demolition a barrier and an excavator", () => {
    const p = sitePicture(g.city, sites([{ node: b1!, kind: "new", at: OLD }, { node: b2!, kind: "demolition", at: OLD }]), NOW);
    expect(p.props.map((x) => x.kind).sort()).toEqual([PropKind.Crane, PropKind.Excavator]);
    const crane = p.props.find((x) => x.kind === PropKind.Crane)!;
    expect(crane.a).toBeGreaterThan(g.city.height[b1!]!); // the mast stands above the building
    expect(p.cages.find((x) => x.node === b2)!.style).toBe(CageStyle.Fence);
    expect(p.facades.find((f) => f.node === b2)!.code).toBe(FACADE_DEMOLITION);
  });

  it("workers at young sites only, few: up to two at the most recent, one at the others, none beyond the cap", () => {
    const all = g.buildings.flat();
    const young = all.map((node, k): BuildingSite => ({ node, kind: "renovation", at: NOW - k * 1000 }));
    const p = sitePicture(g.city, sites(young), NOW);
    expect(p.working).toBe(Math.min(all.length, WORK_SITES_MAX));
    expect(p.workers.length).toBeLessThanOrEqual(WORK_PAIRS_MAX * 2 + (WORK_SITES_MAX - WORK_PAIRS_MAX));
    const per = new Map<number, number>();
    for (const w of p.workers) per.set(w.node, (per.get(w.node) ?? 0) + 1);
    for (const n of per.values()) expect(n).toBeLessThanOrEqual(2);
    // The most recent sites are the ones with workers.
    expect(per.has(all[0]!)).toBe(true);
    expect(per.has(all[all.length - 1]!)).toBe(all.length <= WORK_SITES_MAX);
    // Unique keys, so their lives are told apart.
    expect(new Set(p.workers.map((w) => w.key)).size).toBe(p.workers.length);
  });

  it("left out: sites that name no building; each building once", () => {
    const p = sitePicture(g.city, sites([{ node: g.districts[0]!, kind: "renovation", at: NOW }, { node: -1, kind: "new", at: NOW }, { node: 99999, kind: "new", at: NOW }, { node: b0!, kind: "renovation", at: NOW }, { node: b0!, kind: "renovation", at: NOW }]), NOW);
    expect(p.sites).toBe(1);
    expect(p.cages).toHaveLength(1);
  });

  it("a summarised district: one sign with its words, its buildings wait in its slot", () => {
    const d = g.districts[0]!;
    const buildings = g.buildings[0]!.map((node): BuildingSite => ({ node, kind: "renovation", at: OLD }));
    const p = sitePicture(g.city, sites(buildings, [{ node: d, summary: true, text: "9 of 9 under construction", newFiles: 0 }]), NOW);
    expect(p.summaries).toHaveLength(1);
    const slot = p.summaries[0]!.slot;
    expect(slot).toBeGreaterThan(0);
    expect(p.props.filter((x) => x.kind === PropKind.Sign)).toHaveLength(1);
    expect(p.tags.map((t) => t.text)).toEqual(["9 of 9 under construction"]);
    expect(p.cages.every((c) => c.slot === slot)).toBe(true);
    expect(p.facades.every((f) => f.slot === slot)).toBe(true);
    // A district not summed up keeps slot 0 for its buildings.
    const q = sitePicture(g.city, sites(buildings, [{ node: d, summary: false, newFiles: 0 }]), NOW);
    expect(q.cages.every((c) => c.slot === 0)).toBe(true);
  });

  it("new files: a pit with a barrier on free land of the district, or a sign where there is none", () => {
    const city = sampleCity("S");
    let district = -1;
    for (let i = 0; i < city.nodeCount && district < 0; i++) if (city.kind[i] === NodeKind.District) district = i;
    const p = sitePicture(city, sites([], [{ node: district, summary: false, newFiles: 3, pitText: "3 new files" }]), NOW);
    const kinds = p.props.map((x) => x.kind);
    expect(kinds.length).toBe(1);
    expect([PropKind.Pit, PropKind.Sign]).toContain(kinds[0]);
    if (kinds[0] === PropKind.Pit) expect(p.cages.filter((c) => c.style === CageStyle.Fence)).toHaveLength(1);
    expect(p.tags.map((t) => t.text)).toEqual(["3 new files"]);
    // In the grid city: the pit lies inside the district.
    const d = g.districts[1]!;
    const s = sitePicture(g.city, sites([], [{ node: d, summary: false, newFiles: 1, pitText: "1 new file" }]), NOW);
    expect(s.props).toHaveLength(1);
    const pit = s.props[0]!;
    const o = d * 4;
    expect(pit.x).toBeGreaterThan(g.city.lot[o]!);
    expect(pit.x).toBeLessThan(g.city.lot[o]! + g.city.lot[o + 2]!);
    expect(pit.z).toBeGreaterThan(g.city.lot[o + 1]!);
    expect(pit.z).toBeLessThan(g.city.lot[o + 1]! + g.city.lot[o + 3]!);
  });

  it("caps: as many sites as one message carries, cranes up to CRANES_MAX", () => {
    const city = sampleCity("M");
    const all: number[] = [];
    for (let i = 0; i < city.nodeCount; i++) if (city.kind[i] === NodeKind.Building) all.push(i);
    const p = sitePicture(city, sites(all.map((node, k): BuildingSite => ({ node, kind: "new", at: OLD - k }))), NOW);
    expect(p.sites).toBe(Math.min(all.length, SITES_MAX));
    expect(p.omitted).toBe(Math.max(0, all.length - SITES_MAX));
    expect(p.props.filter((x) => x.kind === PropKind.Crane)).toHaveLength(Math.min(all.length, CRANES_MAX));
    expect(p.workers).toEqual([]);
  });

  it("districtOf: the innermost district", () => {
    expect(districtOf(g.city, b0!)).toBe(g.districts[0]);
    expect(districtOf(g.city, g.cities[0]!)).toBe(-1);
  });
});

describe("nextSiteChange", () => {
  const g = gridCity();
  const b = g.buildings[0]![8]!; // 45 m high
  it("null without anything young", () => {
    expect(nextSiteChange(g.city, null, NOW)).toBeNull();
    expect(nextSiteChange(g.city, { buildings: [{ node: b, kind: "renovation", at: OLD }], districts: [] }, NOW)).toBeNull();
  });

  it("the next course of a young facade, and the end of the work of an analysed one or a demolition", () => {
    const at = NOW - 1000;
    const next = nextSiteChange(g.city, { buildings: [{ node: b, kind: "renovation", at }], districts: [] }, NOW)!;
    expect(next).toBeGreaterThan(NOW);
    expect(next).toBeLessThan(at + YOUNG_MS);
    // At that moment one more course is up.
    const body = g.city.height[b]!; // a flat roof: the body is the height
    expect(facadeCode({ kind: "renovation", at }, body, next + 1)).toBeGreaterThan(facadeCode({ kind: "renovation", at }, body, NOW));
    expect(nextSiteChange(g.city, { buildings: [{ node: b, kind: "demolition", at }], districts: [] }, NOW)).toBe(at + YOUNG_MS);
    expect(nextSiteChange(g.city, { buildings: [{ node: b, kind: "renovation", at, analysed: true }], districts: [] }, NOW)).toBe(at + YOUNG_MS);
  });
});

describe("summaryOpenness", () => {
  it("closed while small on screen, open from close by, smooth between", () => {
    expect(summaryOpenness(0)).toBe(0);
    expect(summaryOpenness(240)).toBe(0);
    expect(summaryOpenness(300)).toBeCloseTo(0.5, 6);
    expect(summaryOpenness(360)).toBe(1);
    expect(summaryOpenness(5000)).toBe(1);
  });
});

describe("mergeLives", () => {
  it("the first picture or no animation: everything stands at once; what is gone is dropped", () => {
    const a = mergeLives(new Map(), ["c1", "c2"], 10, false);
    expect([...a.values()].every((l) => l.appear === STANDING && l.leave === Infinity)).toBe(true);
    const b = mergeLives(a, ["c1"], 11, false);
    expect([...b.keys()]).toEqual(["c1"]);
    expect(livesMoving(b, 11)).toBe(false);
  });

  it("what is new goes up, what stays keeps its time, what is gone comes down and is dropped once down", () => {
    const a = mergeLives(new Map(), ["c1"], 0, false);
    const b = mergeLives(a, ["c1", "c2"], 5, true);
    expect(b.get("c1")).toBe(a.get("c1"));
    const up = b.get("c2")!;
    expect(up.appear).toBeGreaterThanOrEqual(5);
    expect(up.appear).toBeLessThanOrEqual(5 + STAGGER_S);
    expect(livesMoving(b, 5)).toBe(true);
    expect(livesMoving(b, 5 + STAGGER_S + RISE_S + 0.01)).toBe(false);
    const c = mergeLives(b, [], 10, true);
    expect(c.get("c1")!.leave).toBeGreaterThanOrEqual(10);
    expect(livesMoving(c, 10)).toBe(true);
    // Only the picture before counts: later, what is down is dropped.
    const d = mergeLives(c, [], 10 + STAGGER_S + FALL_S + 0.01, true);
    expect(d.size).toBe(0);
  });

  it("an empty picture with animation takes everything down; without, at once", () => {
    const a = mergeLives(new Map(), ["c1", "w1:0", "k1"], 0, false);
    const down = mergeLives(a, [], 3, true);
    expect(down.size).toBe(3);
    expect([...down.values()].every((l) => l.leave !== Infinity)).toBe(true);
    expect(mergeLives(a, [], 3, false).size).toBe(0);
  });

  it("something that comes back while it comes down goes up again", () => {
    const a = mergeLives(new Map(), ["c1"], 0, false);
    const down = mergeLives(a, [], 1, true);
    const back = mergeLives(down, ["c1"], 1.1, true);
    expect(back.get("c1")!.leave).toBe(Infinity);
    expect(back.get("c1")!.appear).toBeGreaterThanOrEqual(1.1);
  });
});

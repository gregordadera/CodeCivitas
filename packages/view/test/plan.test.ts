import { describe, expect, it } from "vitest";
import { dragPicture, lotOf, MarkStyle } from "../src/render/lots.js";
import { planPicture, roomArrow, samePlan, type PlanPreview } from "../src/render/plan.js";
import {
  BoxLook,
  GhostLook,
  isBuilding,
  lotMarks,
  pictureOfDrag,
  PREVIEW_BOXES_MAX,
  PREVIEW_GHOSTS_MAX,
  PREVIEW_LABELS_MAX,
} from "../src/render/preview.js";
import { gridCity } from "./helpers.js";

// Land 220 × 110; district 0 at 15,15 (38 × 38) with buildings of 6 × 6 m at 19 + 10k, 19 + 10r; heights 5 … 45 m.
const { city, districts, buildings } = gridCity();
const [a, b, c] = buildings[0]!;
const far = buildings[3]![0]!;
const plan = (over: Partial<PlanPreview> = {}): PlanPreview => ({ arrivals: [], leaving: [], touched: [], outlines: [], areas: [], floors: [], labels: [], ...over });
const styles = (p: { marks: { style: number }[] }) => p.marks.map((m) => m.style);

describe("preview of a plan: what the city would look like", () => {
  it("shows nothing for no plan, an empty plan and a city without buildings", () => {
    expect(planPicture(city, null)).toBeNull();
    expect(planPicture(city, plan())).toBeNull();
    expect(planPicture({ ...city, stage: "site" }, plan({ leaving: [a!] }))).toBeNull();
    // Only nonsense: nothing to show.
    expect(planPicture(city, plan({ leaving: [0, -1, 99999, districts[0]!], touched: [districts[0]!], arrivals: [{ node: districts[0]!, x: 1, z: 1 }] }))).toBeNull();
  });

  it("puts a ghost with a strong frame on the lot a building would get, and its name above the roof", () => {
    const p = planPicture(city, plan({ arrivals: [{ node: a!, x: 70, z: 30, label: "B0000" }] }))!;
    expect(p.ghosts).toEqual([{ node: a, x: 70, z: 30, look: GhostLook.Arrives }]);
    expect(p.marks).toEqual([{ x: 70, z: 30, w: 6, d: 6, style: MarkStyle.Target }]);
    expect(p.hidden).toEqual([]);
    expect(p.boxes).toEqual([]);
    // Above the roof of the ghost, in the middle of the new lot. Node 0: the words do not dim with a building.
    expect(p.labels).toEqual([{ node: 0, text: "B0000", anchor: [73, city.height[a!]! + 1.2, 33] }]);
  });

  it("tells an estimated lot apart by form: another ghost, a dashed frame", () => {
    const p = planPicture(city, plan({ arrivals: [{ node: a!, x: 70, z: 30, estimate: true }], areas: [{ x: 60, z: 15, w: 50, d: 50 }] }))!;
    expect(p.ghosts[0]!.look).toBe(GhostLook.Estimate);
    // The district as it would be lies under the frame of the lot.
    expect(styles(p)).toEqual([MarkStyle.Area, MarkStyle.Dashed]);
    expect(p.marks[0]).toMatchObject({ x: 60, z: 15, w: 50, d: 50 });
    // An area without a size is no area.
    expect(planPicture(city, plan({ areas: [{ x: 1, z: 1, w: 0, d: 5 }, { x: Number.NaN, z: 1, w: 5, d: 5 }] }))).toBeNull();
  });

  it("shows no ghost on the lot the building has, unless the plan gives it another size", () => {
    const own = lotOf(city, a!);
    expect(planPicture(city, plan({ arrivals: [{ node: a!, x: own.x, z: own.z }] }))).toBeNull();
    // A part of a split beside it: its own footprint and height.
    const p = planPicture(city, plan({ arrivals: [{ node: a!, x: own.x, z: own.z, w: 4, d: 3, height: 7, estimate: true, label: "Part" }] }))!;
    expect(p.ghosts).toEqual([{ node: a, x: own.x, z: own.z, look: GhostLook.Estimate, w: 4, d: 3, height: 7 }]);
    expect(p.marks).toEqual([{ x: own.x, z: own.z, w: 4, d: 3, style: MarkStyle.Dashed }]);
    expect(p.labels[0]!.anchor).toEqual([own.x + 2, 7 + 1.2, own.z + 1.5]);
  });

  it("shows what goes away as a pale ghost in a dashed box with corners on its lot, once", () => {
    const p = planPicture(city, plan({ leaving: [b!, b!, c!, districts[0]!] }))!;
    expect(p.ghosts).toEqual([
      { node: b, ...pick(lotOf(city, b!)), look: GhostLook.Leaves },
      { node: c, ...pick(lotOf(city, c!)), look: GhostLook.Leaves },
    ]);
    // The building itself is not drawn while its ghost stands for it.
    expect(p.hidden).toEqual([b, c]);
    expect(p.boxes).toEqual([
      { ...lotOf(city, b!), bottom: 0, top: city.height[b!], look: BoxLook.Leaves },
      { ...lotOf(city, c!), bottom: 0, top: city.height[c!], look: BoxLook.Leaves },
    ]);
    expect(styles(p)).toEqual([MarkStyle.Home, MarkStyle.Home]);
    expect(p.omitted).toBe(0);
  });

  it("frames what the change reaches, but not what goes anyway", () => {
    const p = planPicture(city, plan({ leaving: [a!], touched: [a!, b!, b!, far] }))!;
    expect(p.marks.filter((m) => m.style === MarkStyle.Partner)).toEqual([
      { ...lotOf(city, b!), style: MarkStyle.Partner },
      { ...lotOf(city, far), style: MarkStyle.Partner },
    ]);
    expect(p.hidden).toEqual([a]);
  });

  it("draws only an outline in the middle of the district when no lot is known", () => {
    const d = districts[1]!;
    const p = planPicture(city, plan({ leaving: [a!], outlines: [{ node: a!, district: d }, { node: a!, district: 99999 }, { node: a!, district: 0 }] }))!;
    const lot = lotOf(city, d);
    const at = { x: lot.x + (lot.w - 6) / 2, z: lot.z + (lot.d - 6) / 2, w: 6, d: 6 };
    // No ghost in the district: only the building at its old place has one.
    expect(p.ghosts.map((g) => g.look)).toEqual([GhostLook.Leaves]);
    expect(p.marks.slice(0, 2)).toEqual([{ ...lot, style: MarkStyle.Area }, { ...at, style: MarkStyle.Dashed }]);
    expect(p.boxes[0]).toEqual({ ...at, bottom: 0, top: city.height[a!], look: BoxLook.Planned });
  });

  it("boxes a floor that goes and one that would come, and drops a floor without a height", () => {
    const p = planPicture(city, plan({ floors: [{ node: c!, bottom: 2, top: 4, kind: "leaves" }, { node: c!, bottom: 15.4, top: 17, kind: "arrives" }, { node: c!, bottom: 5, top: 5, kind: "leaves" }, { node: 0, bottom: 1, top: 2, kind: "leaves" }] }))!;
    expect(p.boxes).toEqual([
      { ...lotOf(city, c!), bottom: 2, top: 4, look: BoxLook.Leaves },
      { ...lotOf(city, c!), bottom: 15.4, top: 17, look: BoxLook.Floor },
    ]);
    expect(p.ghosts).toEqual([]);
    expect(p.hidden).toEqual([]);
  });

  it("puts words above the roof, or at a floor in front of the south facade", () => {
    const own = lotOf(city, b!);
    const p = planPicture(city, plan({ labels: [{ node: b!, text: "Old → New" }, { node: b!, text: "Run(): remove", height: 4 }, { node: b!, text: "" }, { node: 0, text: "land" }] }))!;
    expect(p.labels).toEqual([
      { node: 0, text: "Old → New", anchor: [own.x + 3, city.height[b!]! + 1.2, own.z + 3] },
      { node: 0, text: "Run(): remove", anchor: [own.x + 3, 4, own.z + own.d + 0.4] },
    ]);
    const many = planPicture(city, plan({ labels: Array.from({ length: 40 }, (_, k) => ({ node: b!, text: `w${k}` })) }))!;
    expect(many.labels).toHaveLength(PREVIEW_LABELS_MAX);
  });

  it("keeps to the limits: arrivals first, boxes for the ghosts that do not fit, and says what it left out", () => {
    const arrivals = Array.from({ length: PREVIEW_GHOSTS_MAX + 6 }, (_, k) => ({ node: a!, x: 100 + k, z: 60 }));
    const p = planPicture(city, plan({ arrivals, leaving: [b!, c!] }))!;
    expect(p.ghosts).toHaveLength(PREVIEW_GHOSTS_MAX);
    expect(p.ghosts.every((g) => g.look === GhostLook.Arrives)).toBe(true);
    // The six beyond the limit stand as dashed boxes; what goes keeps the corners on its lot and stays as it is.
    expect(p.boxes.map((x) => x.look)).toEqual(Array(6).fill(BoxLook.Planned));
    expect(p.omitted).toBe(2);
    expect(p.hidden).toEqual([]);
    expect(p.marks.filter((m) => m.style === MarkStyle.Home)).toHaveLength(2);
    const floors = Array.from({ length: PREVIEW_BOXES_MAX + 9 }, (_, k) => ({ node: c!, bottom: k, top: k + 0.5, kind: "leaves" as const }));
    expect(planPicture(city, plan({ floors }))!.boxes).toHaveLength(PREVIEW_BOXES_MAX);
    // Marks of a plan stay far below the buffer, so the frames of a lens keep their room.
    const touched = buildings.flat();
    const areas = Array.from({ length: 600 }, (_, k) => ({ x: k, z: 0, w: 1, d: 1 }));
    expect(planPicture(city, plan({ areas, touched }))!.marks).toHaveLength(512);
  });

  it("knows when two plans show the same", () => {
    const one = plan({ leaving: [a!], labels: [{ node: b!, text: "x" }] });
    expect(samePlan(one, one)).toBe(true);
    expect(samePlan(one, structuredClone(one))).toBe(true);
    expect(samePlan(one, plan({ leaving: [a!], labels: [{ node: b!, text: "y" }] }))).toBe(false);
    expect(samePlan(null, null)).toBe(true);
    expect(samePlan(one, null)).toBe(false);
    expect(samePlan(null, one)).toBe(false);
  });
});

describe("preview: one picture for a drag, a plan and the frames of a lens", () => {
  it("turns the picture of a drag into the common form without changing what it shows", () => {
    const own = lotOf(city, a!);
    const ok = pictureOfDrag(dragPicture(city, a!, { x: 19, z: 46 }, "ok", [{ x: 19, z: 46, w: 6, d: 6 }])!);
    expect(ok.ghosts).toEqual([{ node: a, x: 19, z: 46, look: GhostLook.Arrives }]);
    expect(ok.boxes).toEqual([]);
    expect(ok.labels).toEqual([]);
    expect(ok.marks.at(-1)).toEqual({ x: 19, z: 46, w: 6, d: 6, style: MarkStyle.Target });

    const blocked = pictureOfDrag(dragPicture(city, a!, { x: 24.5, z: 33 }, "blocked", [])!);
    expect(blocked.ghosts.map((g) => g.look)).toEqual([GhostLook.Blocked]);

    const swap = pictureOfDrag(dragPicture(city, a!, { x: 29, z: 29 }, "swap", [])!);
    expect(swap.hidden).toHaveLength(2);
    expect(swap.ghosts.map((g) => [g.x, g.z])).toEqual([[29, 29], [own.x, own.z]]);

    const other = pictureOfDrag(dragPicture(city, a!, { x: 70, z: 30 }, "other-district", [])!);
    expect(other.ghosts).toEqual([]);
    expect(other.boxes).toEqual([{ x: 70, z: 30, w: 6, d: 6, bottom: 0, top: city.height[a!], look: BoxLook.Planned }]);
  });

  it("makes the frames of a lens from lots that have a size, with their colour", () => {
    const marks = lotMarks(city, [{ x: 1, z: 2, w: 3, d: 4, color: "#ff8fb3" }, { x: 5, z: 6, w: 7, d: 8 }, { x: 0, z: 0, w: 0, d: 4 }, { x: Number.NaN, z: 0, w: 1, d: 1 }]);
    expect(marks).toEqual([
      { x: 1, z: 2, w: 3, d: 4, style: MarkStyle.Brownfield, color: "#ff8fb3" },
      { x: 5, z: 6, w: 7, d: 8, style: MarkStyle.Brownfield },
    ]);
    expect(lotMarks(city, null)).toEqual([]);
    expect(lotMarks(city, Array.from({ length: 10 }, (_, k) => ({ x: k, z: 0, w: 1, d: 1 })), 4)).toHaveLength(4);
  });

  it("knows a building from everything else", () => {
    expect(isBuilding(city, a!)).toBe(true);
    expect(isBuilding(city, districts[0]!)).toBe(false);
    expect(isBuilding(city, 0)).toBe(false);
    expect(isBuilding(city, 1.5)).toBe(false);
    expect(isBuilding(city, city.nodeCount)).toBe(false);
  });
});

describe("preview of a plan: buildings that make room", () => {
  it("hides the building, outlines where it stands, puts a hatched ghost where it would stand, and an arrow between", () => {
    const p = planPicture(city, plan({ room: [{ node: b!, x: 29, z: 39 }] }))!;
    const now = lotOf(city, b!);
    expect(p.room).toBe(1);
    expect(p.roomGhosts).toBe(1);
    expect(p.ghosts).toEqual([{ node: b, x: 29, z: 39, look: GhostLook.Estimate }]);
    expect(p.hidden).toEqual([b]);
    expect(p.boxes).toEqual([{ ...now, bottom: 0, top: city.height[b!]!, look: BoxLook.Leaves }]);
    expect(p.marks).toEqual([
      { ...now, style: MarkStyle.Home },
      { x: 29, z: 39, w: 6, d: 6, style: MarkStyle.Dashed },
    ]);
    // From the middle of its lot now towards the new one; the tip stops short of the ghost.
    expect(p.arrows).toHaveLength(1);
    const arrow = p.arrows![0]!;
    expect([arrow.x0, arrow.z0]).toEqual([now.x + 3, now.z + 3]);
    expect(arrow.x1).toBeCloseTo(32);
    expect(arrow.z1).toBeCloseTo(38.4);
  });

  it("leaves out what the plan moves itself, its own lot, and nonsense; arrivals keep the ghosts first", () => {
    expect(planPicture(city, plan({ room: [{ node: a!, x: lotOf(city, a!).x, z: lotOf(city, a!).z }] }))).toBeNull();
    expect(planPicture(city, plan({ room: [{ node: districts[0]!, x: 1, z: 1 }, { node: b!, x: Number.NaN, z: 1 }] }))).toBeNull();
    const p = planPicture(city, plan({ arrivals: [{ node: a!, x: 70, z: 30 }], room: [{ node: a!, x: 19, z: 49 }, { node: c!, x: 29, z: 49 }] }))!;
    expect(p.room).toBe(1);
    expect(p.ghosts.map((g) => g.node)).toEqual([a, c]);
    // With no ghost left, the new place is the box of an estimate and the building stays where it is.
    const crowd = Array.from({ length: PREVIEW_GHOSTS_MAX }, (_, k) => ({ node: buildings[1]![k % 9]!, x: 200, z: 5 + k }));
    const full = planPicture(city, plan({ arrivals: crowd, room: [{ node: c!, x: 29, z: 49 }] }))!;
    expect(full.room).toBe(1);
    expect(full.roomGhosts).toBe(0);
    expect(full.hidden).not.toContain(c);
    expect(full.boxes.some((x) => x.look === BoxLook.Estimate && x.x === 29 && x.z === 49)).toBe(true);
  });

  it("draws the arrow into the middle when the new lot is too close for an arrow to its edge", () => {
    const short = roomArrow({ x: 0, z: 0, w: 6, d: 6 }, { x: 0, z: 5, w: 6, d: 6 })!;
    expect([short.x1, short.z1]).toEqual([3, 8]);
    const edge = roomArrow({ x: 0, z: 0, w: 6, d: 6 }, { x: 0, z: 8, w: 6, d: 6 })!;
    expect(edge.z1).toBeCloseTo(7.4);
    const long = roomArrow({ x: 0, z: 0, w: 6, d: 6 }, { x: 30, z: 0, w: 6, d: 6 })!;
    expect(long.z1).toBe(3);
    expect(long.x1).toBeCloseTo(29.4);
    expect(roomArrow({ x: 0, z: 0, w: 6, d: 6 }, { x: 0.2, z: 0, w: 6, d: 6 })).toBeNull();
  });
});

function pick(lot: { x: number; z: number }): { x: number; z: number } {
  return { x: lot.x, z: lot.z };
}

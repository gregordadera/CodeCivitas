import { describe, expect, it } from "vitest";
import { NodeKind, type CityPackage } from "@codecivitas/core";
import { sitePicture, type ConstructionSites } from "../src/render/construction.js";
import { CAR_PARK_COLORS } from "../src/render/car-parks.js";
import { DecorKind, greensOf } from "../src/render/greens.js";
import { familyOf, ParkFamily, ParkStyle, parkMapColor } from "../src/render/park-kinds.js";
import { TOWN, townRgb } from "../src/render/town-colors.js";
import { NodeState } from "../src/render/types.js";
import {
  drawGreens,
  drawPlates,
  drawWater,
  landBounds,
  minimapBackground,
  minimapFootprints,
  minimapFrame,
  MinimapGesture,
  MINIMAP_LOT_PX,
  MINIMAP_SITE_CELL,
  MINIMAP_SITE_HALF,
  MINIMAP_SITES_MAX,
  minimapSites,
  PARK_KIND_MIN_PX,
  CAR_PARK_SIGN_MIN_PX,
  POND_PARK_MIN_PX,
  MINIMAP_LOTS_MAX,
  minimapLots,
  minimapPoints,
  minimapSize,
  toMap,
  toWorld,
  type MinimapPaint,
  type MinimapRoom,
} from "../src/ui/minimap.js";
import { gridCity, sampleCity } from "./helpers.js";

const DAY: MinimapPaint = { dusk: false, colors: null, palette: null, states: null };

describe("mini map: the land in the panel", () => {
  const { city } = gridCity(); // land 220 × 110

  it("fits the land and takes its shape", () => {
    const frame = minimapFrame(landBounds(city), 208, 156);
    expect(frame.width).toBe(208);
    expect(frame.height).toBeLessThan(156);
    expect(frame.height).toBeGreaterThanOrEqual(64);
    // The whole land is inside, with a margin, and centred.
    const [x0, y0] = toMap(frame, 0, 0);
    const [x1, y1] = toMap(frame, 220, 110);
    expect(x0).toBeGreaterThanOrEqual(4);
    expect(y0).toBeGreaterThanOrEqual(4);
    expect(x1).toBeLessThanOrEqual(frame.width - 4);
    expect(y1).toBeLessThanOrEqual(frame.height - 4);
    expect(x0).toBeCloseTo(frame.width - x1, 6);
    expect(y0).toBeCloseTo(frame.height - y1, 6);
  });

  it("keeps a tall land inside a panel that is at least a thumb wide", () => {
    const frame = minimapFrame({ minX: 0, minZ: 0, maxX: 40, maxZ: 4000 }, 208, 156);
    expect(frame.height).toBe(156);
    expect(frame.width).toBe(64);
    const [x] = toMap(frame, 20, 2000);
    expect(x).toBeCloseTo(32, 6);
  });

  it("converts between panel and world both ways, north up", () => {
    const frame = minimapFrame(landBounds(city), 208, 156);
    const [px, py] = toMap(frame, 150, 30);
    const [x, z] = toWorld(frame, px, py);
    expect(x).toBeCloseTo(150, 9);
    expect(z).toBeCloseTo(30, 9);
    // East is right, south is down.
    expect(toMap(frame, 200, 30)[0]).toBeGreaterThan(px);
    expect(toMap(frame, 150, 90)[1]).toBeGreaterThan(py);
  });
});

describe("mini map: areas in the colours of the lens", () => {
  const { city, cities, districts, buildings } = gridCity();
  const frame = minimapFrame(landBounds(city), 208, 156);
  const collect = (paint: MinimapPaint) => {
    const rects: { x: number; y: number; w: number; h: number; color: string }[] = [];
    const n = drawPlates(city, paint, frame, (x, y, w, h, color) => rects.push({ x, y, w, h, color }));
    expect(n).toBe(rects.length);
    return rects;
  };

  it("draws cities and districts, parents first, at their place", () => {
    const rects = collect(DAY);
    expect(rects).toHaveLength(cities.length + districts.length);
    // First city, then its two districts.
    const [cx, cy] = toMap(frame, 10, 10);
    expect(rects[0]!.x).toBeCloseTo(cx, 6);
    expect(rects[0]!.y).toBeCloseTo(cy, 6);
    expect(rects[0]!.w).toBeCloseTo(90 * frame.scale, 6);
    expect(rects[1]!.w).toBeCloseTo(38 * frame.scale, 6);
    // The street level is darker than the blocks on it.
    const sum = (c: string) => c.match(/\d+/g)!.map(Number).reduce((a, b) => a + b, 0);
    expect(sum(rects[0]!.color)).toBeLessThan(sum(rects[1]!.color));
  });

  it("turns dark at dusk and lets a district glow that holds a highlighted building", () => {
    const states = new Uint8Array(city.nodeCount);
    states[buildings[2]![0]!] = NodeState.Highlighted;
    for (const b of buildings[0]!) states[b] = NodeState.Dimmed;
    states[districts[0]!] = NodeState.Dimmed;
    // The lens colours the highlighted building with an entry of its own palette.
    const colors = Uint16Array.from(city.color);
    colors[buildings[2]![0]!] = 3;
    const rects = collect({ dusk: true, colors, palette: [...city.palette, "#f08c2e"], states });
    const sum = (c: string) => c.match(/\d+/g)!.map(Number).reduce((a, b) => a + b, 0);
    const plain = rects[5]!; // second district of the second city
    const lit = rects[4]!; // first district of the second city: holds the highlighted building
    const dimmed = rects[1]!;
    expect(sum(lit.color)).toBeGreaterThan(sum(plain.color) * 2);
    expect(sum(dimmed.color)).toBeLessThan(sum(plain.color));
    // It glows in the colour of the role: orange, so more red than blue.
    const [r, , b] = lit.color.match(/\d+/g)!.map(Number);
    expect(r!).toBeGreaterThan(b! * 2);
    expect(minimapBackground(true)).not.toBe(minimapBackground(false));
  });

  it("hatches a district whose highlighted buildings are all hatched, and only that one", () => {
    const states = new Uint8Array(city.nodeCount);
    const colors = Uint16Array.from(city.color);
    const palette = [...city.palette, "#ff6b5b", "#ffb3a7"];
    const [likely, possible] = [palette.length - 2, palette.length - 1];
    const mark = (node: number, hatched: boolean) => {
      states[node] = NodeState.Highlighted | (hatched ? NodeState.Hatched : 0);
      colors[node] = hatched ? possible : likely;
    };
    mark(buildings[0]![0]!, true); // only doubts
    mark(buildings[0]![1]!, true);
    mark(buildings[1]![0]!, true); // a doubt first, then a plain one
    mark(buildings[1]![1]!, false);
    mark(buildings[2]![0]!, false); // only plain
    const paint: MinimapPaint = { dusk: true, colors, palette, states };
    const rects: { x: number; y: number; w: number; h: number; color: string }[] = [];
    const hatched: { index: number; lines: number; color: string }[] = [];
    drawPlates(
      city,
      paint,
      frame,
      (x, y, w, h, color) => rects.push({ x, y, w, h, color }),
      (lines, color) => {
        hatched.push({ index: rects.length - 1, lines: lines.length, color });
        // The lines lie inside the rectangle filled just before.
        const r = rects[rects.length - 1]!;
        for (const [x0, y0, x1, y1] of lines) {
          expect(Math.min(x0, x1)).toBeGreaterThanOrEqual(r.x - 1e-6);
          expect(Math.max(x0, x1)).toBeLessThanOrEqual(r.x + r.w + 1e-6);
          expect(Math.min(y0, y1)).toBeGreaterThanOrEqual(r.y - 1e-6);
          expect(Math.max(y0, y1)).toBeLessThanOrEqual(r.y + r.h + 1e-6);
        }
      },
    );
    // Only the first district of the first city: rectangle 1 (after its city).
    expect(hatched.map((h) => h.index)).toEqual([1]);
    expect(hatched[0]!.lines).toBeGreaterThanOrEqual(2);
    const sum = (c: string) => c.match(/\d+/g)!.map(Number).reduce((a, b) => a + b, 0);
    // The lines are darker than the district they lie on.
    expect(sum(hatched[0]!.color)).toBeLessThan(sum(rects[1]!.color) / 2);
    // The district with both kinds takes the colour of the plain building: more saturated than the doubt.
    const channels = (c: string) => c.match(/\d+/g)!.map(Number);
    expect(channels(rects[2]!.color)[1]!).toBeLessThan(channels(rects[1]!.color)[1]!);
    // Without the callback, and without the bit, the rectangles are the same as ever.
    const again: string[] = [];
    drawPlates(city, paint, frame, (_x, _y, _w, _h, color) => again.push(color));
    expect(again).toEqual(rects.map((r) => r.color));
  });

  it("hatches a highlighted district that carries the bit itself, and none that is too small", () => {
    const states = new Uint8Array(city.nodeCount);
    states[districts[3]!] = NodeState.Highlighted | NodeState.Hatched;
    states[districts[2]!] = NodeState.Hatched; // the bit alone does not make a district stand out on the map
    let calls = 0;
    drawPlates(city, { ...DAY, states }, frame, () => {}, () => calls++);
    expect(calls).toBe(1);
    // In a panel where a district is two pixels wide the lighter colour speaks alone.
    const tiny = minimapFrame(landBounds(city), 64, 64);
    calls = 0;
    drawPlates(city, { ...DAY, states }, { ...tiny, scale: 0.05 }, () => {}, () => calls++);
    expect(calls).toBe(0);
  });

  it("leaves out what the lens hides", () => {
    const states = new Uint8Array(city.nodeCount);
    states[districts[3]!] = NodeState.Hidden;
    expect(collect({ ...DAY, states })).toHaveLength(cities.length + districts.length - 1);
  });

  it("skips districts smaller than a pixel in a large land, unless the lens points at them", () => {
    const large = sampleCity("S");
    const small = minimapFrame(landBounds(large), 60, 60);
    let all = 0;
    for (let i = 0; i < large.nodeCount; i++) if (large.kind[i] === 2 || large.kind[i] === 3) all++;
    const drawn = drawPlates(large, DAY, small, () => {});
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThanOrEqual(all);
    // Every rectangle is at least a pixel, so nothing vanishes between two pixels.
    drawPlates(large, DAY, small, (_x, _y, w, h) => {
      expect(w).toBeGreaterThanOrEqual(1);
      expect(h).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("mini map: water and green", () => {
  const city = sampleCity("S");
  const frame = minimapFrame(landBounds(city), 208, 156);
  const greensOfS = greensOf(city);
  /** A park whose kind says something about its district: it keeps a least size (`PARK_KIND_MIN_PX`). */
  const telling = (g: number) => {
    if (greensOfS.kind[g] !== DecorKind.Park || !greensOfS.style[g]) return false;
    const f = familyOf(greensOfS.style[g]!);
    return f !== ParkFamily.Neutral && f !== ParkFamily.CityPark;
  };
  const shows = (g: number) => greensOfS.kind[g] !== DecorKind.Plaza && (telling(g) || Math.max(greensOfS.rect[g * 4 + 2]!, greensOfS.rect[g * 4 + 3]!) * frame.scale >= 1.5);
  const pond = (g: number) => shows(g) && greensOfS.style[g] === ParkStyle.CityPark && Math.min(greensOfS.rect[g * 4 + 2]!, greensOfS.rect[g * 4 + 3]!) * frame.scale >= POND_PARK_MIN_PX;
  type Fill = { x: number; y: number; w: number; h: number; color: string };
  const collect = (draw: typeof drawWater, c: CityPackage, paint: MinimapPaint) => {
    const rects: Fill[] = [];
    const n = draw(c, paint, frame, (x, y, w, h, color) => rects.push({ x, y, w, h, color }));
    return { n, rects };
  };
  const css = (hex: string) => `rgb(${townRgb(hex).join(",")})`;

  it("draws water along the border of every region, with the land inside it", () => {
    let regions = 0;
    for (let i = 1; i < city.nodeCount; i++) {
      if (city.kind[i] === NodeKind.Region && Math.min(city.lot[i * 4 + 2]!, city.lot[i * 4 + 3]!) * frame.scale >= 8) regions++;
    }
    expect(regions).toBeGreaterThan(0);
    const { n, rects } = collect(drawWater, city, DAY);
    expect(n).toBe(regions);
    expect(rects).toHaveLength(2 * regions);
    for (let r = 0; r < rects.length; r += 2) {
      const water = rects[r]!;
      const land = rects[r + 1]!;
      expect(water.color).toBe(css(TOWN.water));
      expect(land.color).toBe(minimapBackground(false));
      // The water is a rim of at least a pixel on every side (up to the rounding of floating point).
      const pixel = 1 - 1e-9;
      expect(land.x - water.x).toBeGreaterThanOrEqual(pixel);
      expect(land.y - water.y).toBeGreaterThanOrEqual(pixel);
      expect(water.x + water.w - (land.x + land.w)).toBeGreaterThanOrEqual(pixel);
      expect(land.w).toBeGreaterThan(0);
      expect(land.h).toBeGreaterThan(0);
    }
    // By day the land is the meadow of the city; at dusk the water is dark like everything else.
    expect(minimapBackground(false)).toBe(css(TOWN.meadow));
    expect(collect(drawWater, city, { ...DAY, dusk: true }).rects[0]!.color).not.toBe(css(TOWN.water));
    // A land without regions has no water.
    expect(collect(drawWater, gridCity().city, DAY).n).toBe(0);
  });

  it("draws free building land in green, the same areas as in the city", () => {
    const greens = greensOfS;
    let expected = 0;
    // A car park is asphalt, with its blue sign as a dot where it is large enough.
    const sign = (g: number) => shows(g) && greens.kind[g] === DecorKind.CarPark && Math.min(greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!) * frame.scale >= CAR_PARK_SIGN_MIN_PX;
    for (let g = 0; g < greens.count; g++) if (shows(g)) expected += pond(g) || sign(g) ? 2 : 1;
    expect(expected).toBeGreaterThan(0);
    const { n, rects } = collect(drawGreens, city, DAY);
    expect(n).toBe(expected);
    expect(rects).toHaveLength(expected);
    const colors = new Set(rects.map((r) => r.color));
    const kinds = Object.values(ParkFamily).map((f) => css(parkMapColor(f)));
    const lot = [css(CAR_PARK_COLORS.asphalt.day), css(CAR_PARK_COLORS.sign.day)];
    expect([...colors].every((c) => c === css(TOWN.park) || c === css(TOWN.cityGreen) || c === css(TOWN.gravel) || c === css(TOWN.water) || kinds.includes(c) || lot.includes(c))).toBe(true);
    // Every car park of the city is there, in its asphalt.
    const parks = greens.carParks ?? [];
    expect(parks.length).toBeGreaterThan(0);
    expect(rects.filter((r) => r.color === lot[0]).length).toBe(parks.filter((p) => shows(p.rect)).length);
    expect(colors.has(css(TOWN.park))).toBe(true);
    for (const r of rects) {
      // Nothing vanishes between two pixels, and all of it lies on the land.
      expect(r.w).toBeGreaterThanOrEqual(1);
      expect(r.h).toBeGreaterThanOrEqual(1);
      expect(r.x).toBeGreaterThanOrEqual(frame.offsetX - 1e-6);
      expect(r.x + r.w).toBeLessThanOrEqual(frame.width - frame.offsetX + 1);
    }
  });

  it("follows the lens: no green where it hides, paler where it dims, dark at dusk; none on building land", () => {
    const greens = greensOf(city);
    let first = -1;
    for (let g = 0; g < greens.count && first < 0; g++) {
      if (greens.kind[g] === DecorKind.Park && Math.max(greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!) * frame.scale >= 1.5) first = g;
    }
    expect(first).toBeGreaterThanOrEqual(0);
    const owner = greens.owner[first]!;
    let owned = 0;
    for (let g = 0; g < greens.count; g++) if (greens.owner[g] === owner && shows(g)) owned += pond(g) ? 2 : 1;
    const all = collect(drawGreens, city, DAY).n;
    const hidden = new Uint8Array(city.nodeCount);
    hidden[owner] = NodeState.Hidden;
    expect(collect(drawGreens, city, { ...DAY, states: hidden }).n).toBe(all - owned);
    const dimmed = new Uint8Array(city.nodeCount).fill(NodeState.Dimmed);
    const pale = collect(drawGreens, city, { ...DAY, states: dimmed });
    expect(pale.n).toBe(all);
    expect(pale.rects.some((r) => r.color === css(TOWN.park))).toBe(false);
    // At dusk the kinds step back into one green and keep no least size; the ponds stay.
    const dusk = collect(drawGreens, city, { ...DAY, dusk: true });
    let atDusk = 0;
    for (let g = 0; g < greens.count; g++) {
      if (greens.kind[g] === DecorKind.Plaza || Math.max(greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!) * frame.scale < 1.5) continue;
      atDusk += greens.style[g] === ParkStyle.CityPark && Math.min(greens.rect[g * 4 + 2]!, greens.rect[g * 4 + 3]!) * frame.scale >= POND_PARK_MIN_PX ? 2 : 1;
    }
    expect(dusk.n).toBe(atDusk);
    expect(dusk.rects.some((r) => r.color === css(TOWN.park))).toBe(false);
    expect(collect(drawGreens, { ...city, stage: "site" }, DAY).n).toBe(0);
  });
});

describe("mini map: selection and marks", () => {
  const { city, cities, buildings } = gridCity();
  const frame = minimapFrame(landBounds(city), 208, 156);

  it("puts a point on the centre of every selected and marked node", () => {
    const b = buildings[1]![4]!;
    const points = minimapPoints(city, frame, [b, cities[1]!], [buildings[3]![0]!]);
    expect(points.map((p) => p.kind)).toEqual(["selection", "selection", "mark"]);
    const [x, y] = toMap(frame, city.lot[b * 4]! + 3, city.lot[b * 4 + 1]! + 3);
    expect(points[0]!.x).toBeCloseTo(x, 6);
    expect(points[0]!.y).toBeCloseTo(y, 6);
    // A building is a point; a city also has an outline.
    expect(points[0]!.width).toBe(0);
    expect(points[1]!.width).toBeCloseTo(90 * frame.scale, 6);
  });

  it("ignores the land and unknown nodes and keeps points inside the panel", () => {
    expect(minimapPoints(city, frame, [0, -1, 99999], [])).toEqual([]);
    const tiny = minimapFrame({ minX: 100, minZ: 40, maxX: 110, maxZ: 50 }, 80, 80); // most of the land is outside
    for (const p of minimapPoints(city, tiny, buildings.flat(), [])) {
      expect(p.x).toBeGreaterThanOrEqual(3);
      expect(p.x).toBeLessThanOrEqual(tiny.width - 3);
      expect(p.y).toBeGreaterThanOrEqual(3);
      expect(p.y).toBeLessThanOrEqual(tiny.height - 3);
    }
  });
});

describe("mini map: lots a lens points at", () => {
  const { city } = gridCity();
  const frame = minimapFrame(landBounds(city), 208, 156);

  it("draws a square on the middle of each lot, never smaller than it can be seen", () => {
    const squares = minimapLots(frame, [{ x: 50, z: 40, size: 2, color: "#ff8fb3" }, { x: 120, z: 60, size: 60, color: "#b08cff" }]);
    const [x, y] = toMap(frame, 50, 40);
    expect(squares[0]).toEqual({ x, y, side: MINIMAP_LOT_PX, color: "#ff8fb3" });
    // A lot that is larger than the smallest square on the map keeps its size.
    expect(squares[1]!.side).toBeCloseTo(60 * frame.scale, 6);
    expect(squares[1]!.side).toBeGreaterThan(MINIMAP_LOT_PX);
    expect(squares[1]!.color).toBe("#b08cff");
  });

  it("keeps the squares inside the panel, drops what is no place, and stops before a carpet", () => {
    const tiny = minimapFrame({ minX: 100, minZ: 40, maxX: 110, maxZ: 50 }, 80, 80);
    for (const s of minimapLots(tiny, [{ x: 0, z: 0, size: 6, color: "#fff" }, { x: 220, z: 110, size: 6, color: "#fff" }])) {
      expect(s.x).toBeGreaterThanOrEqual(s.side / 2);
      expect(s.x).toBeLessThanOrEqual(tiny.width - s.side / 2);
      expect(s.y).toBeGreaterThanOrEqual(s.side / 2);
      expect(s.y).toBeLessThanOrEqual(tiny.height - s.side / 2);
    }
    expect(minimapLots(frame, [{ x: Number.NaN, z: 1, size: 6, color: "#fff" }, { x: 1, z: 1, size: Number.POSITIVE_INFINITY, color: "#fff" }])).toEqual([]);
    expect(minimapLots(frame, Array.from({ length: MINIMAP_LOTS_MAX + 20 }, (_, k) => ({ x: k % 200, z: 50, size: 6, color: "#fff" })))).toHaveLength(MINIMAP_LOTS_MAX);
    expect(minimapLots(frame, [])).toEqual([]);
  });
});

describe("mini map: click and drag", () => {
  const { city } = gridCity();
  const frame = minimapFrame(landBounds(city), 208, 156);
  // The view shows the ground 40..100 × 20..60, its centre is (70, 40).
  const outline = [40, 60, 100, 60, 100, 20, 40, 20];
  const centre: [number, number] = [70, 40];
  const at = (x: number, z: number) => toMap(frame, x, z);

  it("flies to a click outside the field of view", () => {
    const g = new MinimapGesture(frame, outline, centre, ...at(180, 80));
    const move = g.press()!;
    expect(move.type).toBe("fly");
    expect(move.x).toBeCloseTo(180, 9);
    expect(move.z).toBeCloseTo(80, 9);
    expect(g.release()).toBeNull(); // the press already did it
  });

  it("flies to a click inside the field of view when the pointer is released", () => {
    const g = new MinimapGesture(frame, outline, centre, ...at(90, 30));
    expect(g.press()).toBeNull();
    const [px, py] = at(90, 30);
    expect(g.drag(px + 1, py + 1)).toBeNull(); // a shaky click is still a click
    const move = g.release()!;
    expect(move.type).toBe("fly");
    expect(move.x).toBeCloseTo(90, 9);
    expect(move.z).toBeCloseTo(30, 9);
  });

  it("moves the view with the pointer when the field of view is dragged", () => {
    const g = new MinimapGesture(frame, outline, centre, ...at(90, 30));
    g.press();
    const move = g.drag(...at(120, 55))!;
    expect(move.type).toBe("move");
    // The pointer went 30 m east and 25 m south, and so does the centre of the view.
    expect(move.x).toBeCloseTo(100, 9);
    expect(move.z).toBeCloseTo(65, 9);
    expect(g.isDragging).toBe(true);
    // Back near the start is still a drag, not a click.
    const back = g.drag(...at(90.2, 30))!;
    expect(back.x).toBeCloseTo(70.2, 9);
    expect(g.release()).toBeNull();
  });

  it("keeps dragging after a press outside: the view follows from where it flew to", () => {
    const g = new MinimapGesture(frame, outline, centre, ...at(180, 80));
    g.press();
    const move = g.drag(...at(170, 70))!;
    expect(move).toEqual({ type: "move", x: expect.closeTo(170, 9), z: expect.closeTo(70, 9) });
  });

  it("treats everything as outside when there is no field of view", () => {
    const g = new MinimapGesture(frame, [], centre, ...at(70, 40));
    expect(g.press()).toMatchObject({ type: "fly" });
  });
});

describe("mini map: room in the window", () => {
  // The room is the free rectangle of the cockpit: panels and code took their part already.
  const room: MinimapRoom = { wanted: true, city: true, mapView: false, width: 1500, height: 900, captionOpen: false };

  it("is shown in a roomy city and smaller in a tight one", () => {
    expect(minimapSize(room)).toEqual({ width: 208, height: 156 });
    expect(minimapSize({ ...room, width: 1000 })).toEqual({ width: 148, height: 112 });
    expect(minimapSize({ ...room, height: 600 })).toEqual({ width: 148, height: 112 });
  });

  it("is hidden when switched off, without a city and on the map from above", () => {
    expect(minimapSize({ ...room, wanted: false })).toBeNull();
    expect(minimapSize({ ...room, city: false })).toBeNull();
    expect(minimapSize({ ...room, mapView: true })).toBeNull();
  });

  it("gives way where the city is small, and to the captions", () => {
    expect(minimapSize({ ...room, width: 599 })).toBeNull();
    expect(minimapSize({ ...room, height: 339 })).toBeNull(); // e.g. the upper half above the code
    expect(minimapSize({ ...room, width: 600, height: 340 })).toEqual({ width: 148, height: 112 });
    expect(minimapSize({ ...room, width: 1100, captionOpen: true })).toBeNull();
    expect(minimapSize({ ...room, captionOpen: true })).not.toBeNull();
  });
});

describe("mini map: the strongest colour of a tiered lens", () => {
  const { city, buildings } = gridCity();
  const frame = minimapFrame(landBounds(city), 208, 156);

  it("lights a district in the colour of its strongest building when the lens orders its palette", () => {
    const states = new Uint8Array(city.nodeCount);
    const colors = Uint16Array.from(city.color);
    const palette = [...city.palette, "#1e6170", "#2ea67a", "#fdf07a"];
    const [weak, mid, strong] = [palette.length - 3, palette.length - 2, palette.length - 1];
    const district = buildings[0]!;
    states[district[0]!] = NodeState.Highlighted;
    colors[district[0]!] = mid;
    states[district[1]!] = NodeState.Highlighted;
    colors[district[1]!] = strong;
    states[district[2]!] = NodeState.Highlighted;
    colors[district[2]!] = weak;
    const plate = (strongest: boolean) => {
      const out: string[] = [];
      drawPlates(city, { dusk: true, colors, palette, states, strongest }, frame, (_x, _y, _w, _h, color) => out.push(color));
      return out[1]!; // the first district, after its city
    };
    const sum = (c: string) => c.match(/\d+/g)!.map(Number).slice(0, 3).reduce((a, b) => a + b, 0);
    // Without the order the first highlighted building (the mid one) lights it; with it the strongest, the light one.
    expect(plate(false)).not.toBe(plate(true));
    expect(sum(plate(true))).toBeGreaterThan(sum(plate(false)));
  });
});

describe("footprints on the mini map", () => {
  it("draws one dot per spot, the freshest on top, kept inside the panel", () => {
    const city = sampleCity("S");
    const frame = minimapFrame(landBounds(city), 160, 160);
    const buildings = [...city.kind.keys()].filter((i) => city.kind[i] === NodeKind.Building);
    const [a, b] = [buildings[0]!, buildings[buildings.length - 1]!];
    const dots = minimapFootprints(city, frame, [
      { node: a, color: "#111111", age: "earlier", stale: false },
      { node: a, color: "#222222", age: "fresh", stale: false },
      { node: b, color: "#333333", age: "earlier", stale: true },
      { node: 0, color: "#444444", age: "fresh", stale: false },
      { node: city.nodeCount + 5, color: "#555555", age: "fresh", stale: false },
    ]);
    expect(dots.map((d) => d.color)).toEqual(["#333333", "#222222"]);
    expect(dots[1]!.radius).toBeGreaterThan(dots[0]!.radius);
    for (const d of dots) {
      expect(d.x).toBeGreaterThanOrEqual(d.radius);
      expect(d.x).toBeLessThanOrEqual(frame.width - d.radius);
      expect(d.y).toBeGreaterThanOrEqual(d.radius);
      expect(d.y).toBeLessThanOrEqual(frame.height - d.radius);
    }
    expect(minimapFootprints(city, frame, [])).toEqual([]);
  });
});

describe("mini map and 2D map: the kinds of parks", () => {
  const city = sampleCity("S");
  const frame = minimapFrame(landBounds(city), 208, 156);
  const css = (hex: string) => `rgb(${townRgb(hex).join(",")})`;
  const greens = greensOf(city);
  const fills = (paint: MinimapPaint) => {
    const rects: { x: number; y: number; w: number; h: number; color: string }[] = [];
    drawGreens(city, paint, frame, (x, y, w, h, color) => rects.push({ x, y, w, h, color }));
    return rects;
  };

  it("shows every park that says something about its district in the tone of its family, at least a few pixels wide", () => {
    const families = new Map<number, number>();
    for (let g = 0; g < greens.count; g++) {
      if (greens.kind[g] !== DecorKind.Park || !greens.style[g]) continue;
      const f = familyOf(greens.style[g]!);
      if (f !== ParkFamily.Neutral && f !== ParkFamily.CityPark) families.set(f, (families.get(f) ?? 0) + 1);
    }
    expect(families.size).toBeGreaterThan(1);
    const rects = fills(DAY);
    for (const [family, count] of families) {
      const mine = rects.filter((r) => r.color === css(parkMapColor(family as ParkFamily)));
      expect(mine).toHaveLength(count);
      // Smaller, its tone would not be told from the green around it: in this overview most are one or two pixels.
      for (const r of mine) expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(PARK_KIND_MIN_PX - 1e-9);
    }
    // A park without a meaning keeps the green.
    expect(rects.some((r) => r.color === css(TOWN.park))).toBe(true);
  });

  it("lays the telling parks over the plain green and the ponds of the city parks over all", () => {
    const rects = fills(DAY);
    const kinds = new Set(Object.values(ParkFamily).filter((f) => f !== ParkFamily.Neutral && f !== ParkFamily.CityPark).map((f) => css(parkMapColor(f))));
    const firstKind = rects.findIndex((r) => kinds.has(r.color));
    const lastPlain = rects.map((r) => r.color === css(TOWN.park) || r.color === css(TOWN.cityGreen) || r.color === css(TOWN.gravel)).lastIndexOf(true);
    expect(firstKind).toBeGreaterThan(lastPlain);
    const ponds = rects.filter((r) => r.color === css(TOWN.water));
    expect(ponds.length).toBeGreaterThan(0);
    expect(rects.findIndex((r) => r.color === css(TOWN.water))).toBe(rects.length - ponds.length);
    // A pond lies in the middle of its city park.
    for (const p of ponds) {
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      expect(rects.some((r) => r.color !== css(TOWN.water) && Math.abs(r.x + r.w / 2 - cx) < 0.01 && Math.abs(r.y + r.h / 2 - cy) < 0.01)).toBe(true);
    }
  });

  it("lets the kinds step back while a lens asks: one green, no least size", () => {
    const rects = fills({ ...DAY, dusk: true });
    const kinds = Object.values(ParkFamily).map((f) => css(parkMapColor(f)));
    expect(rects.some((r) => kinds.includes(r.color))).toBe(false);
  });

  it("dims a telling park with its district", () => {
    const states = new Uint8Array(city.nodeCount).fill(NodeState.Dimmed);
    const kinds = Object.values(ParkFamily).map((f) => css(parkMapColor(f)));
    expect(fills({ ...DAY, states }).some((r) => kinds.includes(r.color))).toBe(false);
  });
});

describe("mini map: buildings under construction", () => {
  const { city, districts, buildings } = gridCity();
  const frame = minimapFrame(landBounds(city), 208, 156);
  const sites: ConstructionSites = {
    buildings: [
      { node: buildings[0]![0]!, kind: "renovation", at: 1 },
      { node: buildings[0]![8]!, kind: "new", at: 2 },
      { node: buildings[1]![4]!, kind: "demolition", at: 3 },
      // A district the city sums up: its buildings wait for the user to come close.
      { node: buildings[3]![0]!, kind: "renovation", at: 4 },
      { node: buildings[3]![4]!, kind: "new", at: 5 },
    ],
    districts: [
      { node: districts[3]!, summary: true, newFiles: 0 },
      { node: districts[2]!, summary: false, newFiles: 2 },
    ],
  };
  const marks = (states: Uint8Array | null = null) => minimapSites(city, frame, sitePicture(city, sites, 10), sites, states);

  it("marks every site as the city shows it from afar: scaffold, demolition, pit, summed-up district", () => {
    const all = marks();
    const kinds = all.map((m) => m.kind).sort();
    expect(kinds).toEqual(["demolition", "pit", "scaffold", "scaffold", "summary"]);
    // The demolition at its building, the summed-up district in its middle.
    const at = (node: number) => toMap(frame, city.lot[node * 4]! + city.lot[node * 4 + 2]! / 2, city.lot[node * 4 + 1]! + city.lot[node * 4 + 3]! / 2);
    const demolition = all.find((m) => m.kind === "demolition")!;
    const [dx, dy] = at(buildings[1]![4]!);
    expect(Math.hypot(demolition.x - dx, demolition.y - dy)).toBeLessThan(1);
    const summary = all.find((m) => m.kind === "summary")!;
    const [sx, sy] = at(districts[3]!);
    expect(Math.hypot(summary.x - sx, summary.y - sy)).toBeLessThan(1);
    for (const m of all) {
      expect(m.x).toBeGreaterThanOrEqual(MINIMAP_SITE_HALF);
      expect(m.x).toBeLessThanOrEqual(frame.width - MINIMAP_SITE_HALF);
    }
  });

  it("shares one mark between sites closer than a cell, the weightiest first", () => {
    const small = minimapFrame(landBounds(city), 64, 64);
    const crowded: ConstructionSites = { buildings: [{ node: buildings[0]![0]!, kind: "renovation", at: 1 }, { node: buildings[0]![1]!, kind: "demolition", at: 1 }], districts: [] };
    const all = minimapSites(city, small, sitePicture(city, crowded, 10), crowded);
    expect(all).toHaveLength(1);
    expect(all[0]!.kind).toBe("demolition");
    expect(MINIMAP_SITE_CELL).toBeGreaterThan(MINIMAP_SITE_HALF);
  });

  it("leaves out what the lens hides, and draws nothing without sites", () => {
    const states = new Uint8Array(city.nodeCount);
    states[buildings[1]![4]!] = NodeState.Hidden;
    states[districts[2]!] = NodeState.Hidden;
    expect(marks(states).map((m) => m.kind).sort()).toEqual(["scaffold", "scaffold", "summary"]);
    expect(minimapSites(city, frame, null, null)).toEqual([]);
    expect(minimapSites({ ...city, stage: "site" }, frame, sitePicture(city, sites, 10), sites)).toEqual([]);
    expect(MINIMAP_SITES_MAX).toBeGreaterThan(100);
  });
});

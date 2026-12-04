import { describe, expect, it } from "vitest";
import { clearShift, guidePlace, RING_MARGIN, GAP, type Box } from "../src/ui/guide-place.js";

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
const moved = (b: Box, dx: number, dy: number): Box => box(b.left + dx, b.top - dy, b.right + dx, b.bottom - dy);
const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const ring = (b: Box) => box(b.left - RING_MARGIN, b.top - RING_MARGIN, b.right + RING_MARGIN, b.bottom + RING_MARGIN);

// Measured in the window at 800 × 494 (German, practice city, topic 5 step 2): the card's home after the CSS, the city,
// the box of compass and map, the building card's button "Deinen Agenten fragen".
const W800 = {
  home: box(123, 288, 723, 450),
  within: box(46, 44, 800, 464),
  mapbox: box(54, 257, 200, 456),
  ask: box(466, 281, 617, 305),
  card: box(453, 52, 792, 312),
};
// And at 375 × 812: the card is as wide as the city, the building card a sheet at the bottom.
const W375 = {
  home: box(6, 518, 369, 716),
  within: box(0, 44, 375, 730),
  mapbox: box(8, 641, 154, 722),
  ask: box(169, 635, 321, 659),
  compass: box(16, 649, 64, 697),
};

describe("clearShift", () => {
  it("moves the card right of an obstacle it meets, within the city", () => {
    expect(clearShift(W800.home, W800.mapbox, W800.within)).toBe(69);
    expect(clearShift(box(300, 288, 700, 450), W800.mapbox, W800.within)).toBe(0);
    // Never past the right edge of the city.
    expect(clearShift(box(60, 288, 790, 450), W800.mapbox, W800.within)).toBe(2);
  });
});

describe("guidePlace", () => {
  it("stays home, beside compass and map, when the control of the step is free there", () => {
    const p = guidePlace({ home: W800.home, within: W800.within, target: box(0, 60, 46, 100), keep: [W800.mapbox], current: null });
    expect(p).toEqual({ place: "bottom", dx: 69, dy: 0, cover: 0 });
    expect(guidePlace({ home: W800.home, within: W800.within, target: null, keep: [W800.mapbox], current: null }).place).toBe("bottom");
  });

  it("goes to the top of the city when it covers the button of the step at 800 × 494 (the case of picture 02)", () => {
    const p = guidePlace({ home: W800.home, within: W800.within, target: W800.ask, keep: [W800.mapbox], current: null });
    expect(p.place).toBe("top");
    expect(p.cover).toBe(0);
    const at = moved(W800.home, p.dx, p.dy);
    expect(at.top).toBe(W800.within.top + GAP);
    expect(meets(at, ring(W800.ask))).toBe(false);
    expect(meets(at, W800.mapbox)).toBe(false);
  });

  it("goes to the top on a phone, for the button of the sheet and for the compass under the card", () => {
    for (const target of [W375.ask, W375.compass]) {
      const p = guidePlace({ home: W375.home, within: W375.within, target, keep: [W375.mapbox], current: null });
      expect(p.place).toBe("top");
      const at = moved(W375.home, p.dx, p.dy);
      expect(meets(at, ring(target))).toBe(false);
      expect(at.top).toBeGreaterThanOrEqual(W375.within.top);
    }
  });

  it("on a phone keeps compass and map free by standing at the top, below the filter bar of a lens", () => {
    const p = guidePlace({ home: W375.home, within: W375.within, target: null, keep: [W375.mapbox], current: null });
    expect(p.place).toBe("top");
    expect(meets(moved(W375.home, p.dx, p.dy), W375.mapbox)).toBe(false);
    const filters = box(8, 52, 300, 120);
    const q = guidePlace({ home: W375.home, within: W375.within, target: null, keep: [W375.mapbox, filters], current: null });
    const at = moved(W375.home, q.dx, q.dy);
    expect(q.place).toBe("top");
    expect(meets(at, filters) || meets(at, W375.mapbox)).toBe(false);
    // A city too short for the card between bar and map: home.
    const short = box(0, 44, 375, 330);
    const home = box(6, 120, 369, 316);
    expect(guidePlace({ home, within: short, target: null, keep: [box(8, 240, 154, 322), box(8, 52, 300, 120)], current: null }).place).toBe("bottom");
  });

  it("rises above compass and map rather than covering the building card at the top (1280 × 800, code open)", () => {
    // Measured: the code beside a city of 617 px; the card cannot pass the map, the building card stands top right.
    const home = box(58, 575, 651, 756);
    const within = box(46, 44, 663, 770);
    const mapbox = box(54, 563, 200, 762);
    const card = box(377, 52, 655, 333);
    const code = box(663, 44, 1280, 770);
    const p = guidePlace({ home, within, target: code, keep: [mapbox], soft: [card], current: null });
    expect(p.place).toBe("raised");
    const at = moved(home, p.dx, p.dy);
    expect(at.bottom).toBe(mapbox.top - GAP);
    expect(meets(at, mapbox) || meets(at, card) || meets(at, ring(code))).toBe(false);
    // Without the building card the top would do as well; home still loses (it stands on the map).
    expect(guidePlace({ home, within, target: code, keep: [mapbox], current: null }).place).toBe("top");
  });

  it("covers the building card rather than the control of the step", () => {
    const p = guidePlace({ home: W800.home, within: W800.within, target: W800.ask, keep: [W800.mapbox], soft: [W800.card], current: null });
    expect(p.place).not.toBe("bottom");
    expect(p.cover).toBe(0);
    expect(meets(moved(W800.home, p.dx, p.dy), W800.mapbox)).toBe(false);
  });

  it("covers least of a large control when no place leaves it free, home winning a close call", () => {
    // The whole building card at 800 × 494: at the bottom the card covers its lower edge, at the top far more.
    const p = guidePlace({ home: W800.home, within: W800.within, target: W800.card, keep: [W800.mapbox], current: null });
    expect(p.place).toBe("bottom");
    expect(p.cover).toBeGreaterThan(0);
    expect(p.cover).toBeLessThan(0.2);
  });

  it("moves aside of a short filter bar at the top", () => {
    const filters = box(54, 52, 180, 90);
    const p = guidePlace({ home: W800.home, within: W800.within, target: W800.ask, keep: [W800.mapbox, filters], current: null });
    expect(p.place).toBe("top");
    const at = moved(W800.home, p.dx, p.dy);
    expect(meets(at, filters)).toBe(false);
    expect(meets(at, ring(W800.ask))).toBe(false);
  });

  it("goes right below a long filter bar it cannot pass", () => {
    const filters = box(54, 52, 700, 90);
    const p = guidePlace({ home: W800.home, within: W800.within, target: W800.ask, keep: [W800.mapbox, filters], current: null });
    expect(p.place).toBe("top");
    const at = moved(W800.home, p.dx, p.dy);
    expect(at.top).toBe(filters.bottom + GAP);
    expect(meets(at, filters)).toBe(false);
    expect(meets(at, ring(W800.ask))).toBe(false);
  });

  it("does not stand on a long filter bar for a control it covers only in part at home", () => {
    // Below the bar it would cover the control as well: home, which covers less, and not the bar.
    const filters = box(54, 52, 700, 200);
    const target = box(300, 270, 400, 300);
    const p = guidePlace({ home: W800.home, within: W800.within, target, keep: [W800.mapbox, filters], current: null });
    const top = moved(W800.home, 0, W800.home.top - W800.within.top - GAP);
    expect(meets(top, filters)).toBe(true);
    expect(p.place).toBe("bottom");
    expect(p.cover).toBeGreaterThan(0);
    expect(p.cover).toBeLessThan(0.5);
  });

  it("holds its place while it fits, so the clock of the guide never makes it jump", () => {
    // At the top for the button; the button is still free there: it stays, although home would fit too now.
    const free = box(0, 60, 46, 100);
    expect(guidePlace({ home: W800.home, within: W800.within, target: free, keep: [W800.mapbox], current: "top" }).place).toBe("top");
    // Every tick with the same input gives the same place.
    let current: "top" | "bottom" | null = null;
    const seen = new Set<string>();
    for (let tick = 0; tick < 8; tick++) {
      current = guidePlace({ home: W800.home, within: W800.within, target: W800.ask, keep: [W800.mapbox], current }).place;
      seen.add(current);
    }
    expect([...seen]).toEqual(["top"]);
  });

  it("starts again from home for a new step", () => {
    const free = box(0, 60, 46, 100);
    expect(guidePlace({ home: W800.home, within: W800.within, target: free, keep: [W800.mapbox], current: null }).place).toBe("bottom");
  });

  it("leaves a place that has come to cover the control", () => {
    // The control moved under the card at the top (a panel opened): back home, where it is free.
    const p = guidePlace({ home: W800.home, within: W800.within, target: box(300, 100, 400, 130), keep: [W800.mapbox], current: "top" });
    expect(p.place).toBe("bottom");
    expect(p.cover).toBe(0);
  });

  it("has no place at the top when the city is no taller than the card", () => {
    const within = box(46, 280, 800, 464);
    const p = guidePlace({ home: W800.home, within, target: W800.ask, keep: [W800.mapbox], current: null });
    expect(p.place).toBe("bottom");
    expect(p.cover).toBeGreaterThan(0);
  });
});

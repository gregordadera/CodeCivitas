// Pointing from the structure tree: what the mark stands on (`render/pointer-mark.ts`) and where
// the arrow at the edge of the picture stands for a place outside it (`app/pointer-edge.ts`). Without DOM and GPU.
import { describe, expect, it } from "vitest";
import { NodeKind } from "@codecivitas/core";
import {
  AREA_BEACON,
  areaBeaconShow,
  POINTER,
  pointerPing,
  pointerRgb,
  pointerTarget,
  ringRadiusPx,
  samePointer,
} from "../src/render/pointer-mark.js";
import { EDGE_ARROW_HALF, EDGE_INSIDE, EDGE_MARGIN, edgeArrow, freeRect } from "../src/app/pointer-edge.js";
import { NodeState } from "../src/render/types.js";

/** Land 0, city 1, district 2, building 3 (8 × 4 m, 30 m tall). */
function tiny() {
  const lot = Float32Array.from([0, 0, 400, 300, 10, 10, 200, 100, 20, 20, 100, 50, 40, 30, 8, 4]);
  return { nodeCount: 4, kind: Uint8Array.from([NodeKind.Land, NodeKind.City, NodeKind.District, NodeKind.Building]), lot, height: Float32Array.from([0, 0, 0, 30]) };
}

describe("the mark of pointing", () => {
  it("stands on the roof of a building, at the middle of its lot", () => {
    const t = pointerTarget(tiny(), null, 3)!;
    expect(t.kind).toBe("building");
    expect(t.anchor).toEqual([44, 30, 32]);
    expect(t.rect).toEqual([40, 30, 8, 4]);
    // The silhouette from afar, as the marks of a lens weigh it.
    expect(t.size).toBeCloseTo(Math.sqrt(8 * 30));
  });

  it("stands on the ground at the middle of an area, whose plate it outlines", () => {
    const t = pointerTarget(tiny(), null, 2)!;
    expect(t.kind).toBe("area");
    expect(t.anchor).toEqual([70, 0, 45]);
    expect(t.rect).toEqual([20, 20, 100, 50]);
    expect(pointerTarget(tiny(), null, 0)!.kind).toBe("area");
  });

  it("is nothing for a hidden node, a node out of range, no node and no city", () => {
    const states = Uint8Array.from([0, 0, 0, NodeState.Hidden]);
    expect(pointerTarget(tiny(), states, 3)).toBe(null);
    // Dimmed or highlighted it is still pointed at.
    expect(pointerTarget(tiny(), Uint8Array.from([0, 0, 0, NodeState.Dimmed]), 3)).not.toBe(null);
    expect(pointerTarget(tiny(), null, 4)).toBe(null);
    expect(pointerTarget(tiny(), null, -1)).toBe(null);
    expect(pointerTarget(tiny(), null, 1.5)).toBe(null);
    expect(pointerTarget(tiny(), null, null)).toBe(null);
    expect(pointerTarget(null, null, 3)).toBe(null);
  });

  it("knows the same mark, so a call that changes nothing draws no frame", () => {
    const city = tiny();
    expect(samePointer(pointerTarget(city, null, 3), pointerTarget(city, null, 3))).toBe(true);
    expect(samePointer(pointerTarget(city, null, 3), pointerTarget(city, null, 2))).toBe(false);
    expect(samePointer(null, null)).toBe(true);
    expect(samePointer(null, pointerTarget(city, null, 3))).toBe(false);
  });

  it("keeps a ring of a least size, however small the building is on screen", () => {
    expect(ringRadiusPx(0)).toBe(POINTER.ringMinPx);
    expect(ringRadiusPx(1)).toBe(POINTER.ringMinPx);
    expect(ringRadiusPx(100)).toBeGreaterThan(50);
  });

  it("lets the beacon of an area go as the area grows on screen", () => {
    expect(areaBeaconShow(10)).toBe(1);
    expect(areaBeaconShow(AREA_BEACON.from)).toBe(1);
    expect(areaBeaconShow((AREA_BEACON.from + AREA_BEACON.to) / 2)).toBeCloseTo(0.5);
    expect(areaBeaconShow(AREA_BEACON.to)).toBe(0);
  });

  it("pings in a steady rhythm, and stands still without time", () => {
    expect(pointerPing(null)).toBe(null);
    expect(pointerPing(Number.NaN)).toBe(null);
    expect(pointerPing(0)).toBe(0);
    expect(pointerPing(POINTER.pingMs / 2)).toBeCloseTo(0.5);
    expect(pointerPing(POINTER.pingMs * 3 + 1)).toBeCloseTo(1 / POINTER.pingMs);
  });

  it("has a colour of its own, apart from selection and highlight, and a dark rim", () => {
    expect(POINTER.color).not.toBe("#ff7a00");
    expect(POINTER.color).not.toBe("#ffc93c");
    const [r, g, b] = pointerRgb(POINTER.color);
    const [rr, rg, rb] = pointerRgb(POINTER.rim);
    // Light against dark: the rim makes it read on any ground.
    expect(0.299 * r + 0.587 * g + 0.114 * b - (0.299 * rr + 0.587 * rg + 0.114 * rb)).toBeGreaterThan(0.5);
  });
});

describe("the arrow at the edge", () => {
  const free = { x0: 0, y0: 0, x1: 800, y1: 600 };

  it("stands at the real edge and steps aside for a box in the corner", () => {
    const miniMap = { x0: 0, y0: 450, x1: 200, y1: 600 };
    // Below and left of the picture: the tip would land on the mini map; it slides right past it.
    const a = edgeArrow({ x: -200, y: 900, behind: false }, free, { covers: [miniMap] })!;
    expect(a.y).toBeCloseTo(600 - EDGE_MARGIN);
    expect(a.x - EDGE_ARROW_HALF).toBeGreaterThanOrEqual(200);
    expect(a.angle).toBeGreaterThan(Math.PI / 2);
    // Not in the way: the box changes nothing.
    const b = edgeArrow({ x: 600, y: 900, behind: false }, free, { covers: [miniMap] })!;
    expect(b).toEqual(edgeArrow({ x: 600, y: 900, behind: false }, free));
  });

  it("counts a place under a box as outside, and moves inwards past a box over a whole edge", () => {
    const card = { x0: 560, y0: 8, x1: 792, y1: 200 };
    expect(edgeArrow({ x: 700, y: 100, behind: false }, free, { covers: [card] })).not.toBe(null);
    const sheet = { x0: 0, y0: 400, x1: 800, y1: 600 };
    const a = edgeArrow({ x: 400, y: 2000, behind: false }, free, { covers: [sheet] })!;
    expect(a.y + EDGE_ARROW_HALF).toBeLessThanOrEqual(400);
  });

  it("is not there while the place is in the picture", () => {
    expect(edgeArrow({ x: 400, y: 300, behind: false }, free)).toBe(null);
    expect(edgeArrow({ x: EDGE_INSIDE + 1, y: 300, behind: false }, free)).toBe(null);
    expect(edgeArrow(null, free)).toBe(null);
    expect(edgeArrow({ x: Number.NaN, y: 0, behind: false }, free)).toBe(null);
  });

  it("stands at the edge on the line from the middle towards the place, pointing at it", () => {
    const right = edgeArrow({ x: 2000, y: 300, behind: false }, free)!;
    expect(right.x).toBeCloseTo(800 - EDGE_MARGIN);
    expect(right.y).toBeCloseTo(300);
    expect(right.angle).toBeCloseTo(0);
    const up = edgeArrow({ x: 400, y: -900, behind: false }, free)!;
    expect(up.y).toBeCloseTo(EDGE_MARGIN);
    expect(up.angle).toBeCloseTo(-Math.PI / 2);
    // Up and to the left: the corner it reaches first.
    const corner = edgeArrow({ x: -10_000, y: -10_000, behind: false }, free)!;
    expect(corner.y).toBeCloseTo(EDGE_MARGIN);
    expect(corner.x).toBeGreaterThan(EDGE_MARGIN - 1e-6);
    expect(corner.x).toBeLessThan(200);
  });

  it("counts a place near the edge of the picture as outside, so its mark is never cut in half unseen", () => {
    expect(edgeArrow({ x: 801, y: 300, behind: false }, free)).not.toBe(null);
    expect(edgeArrow({ x: 800 - EDGE_INSIDE / 2, y: 300, behind: false }, free)).not.toBe(null);
  });

  it("points at a place behind the camera by its direction, and down when it is straight behind", () => {
    // Behind the camera a point on the screen still means outside.
    const left = edgeArrow({ x: 300, y: 300, behind: true }, free)!;
    expect(left).not.toBe(null);
    expect(left.x).toBeCloseTo(EDGE_MARGIN);
    const straight = edgeArrow({ x: 400, y: 300, behind: true }, free)!;
    expect(straight.angle).toBeCloseTo(Math.PI / 2);
    expect(straight.y).toBeCloseTo(600 - EDGE_MARGIN);
  });

  it("treats a place under a panel as outside the free part", () => {
    const covered = { x0: 0, y0: 0, x1: 500, y1: 600 };
    const a = edgeArrow({ x: 650, y: 300, behind: false }, covered)!;
    expect(a.x).toBeCloseTo(500 - EDGE_MARGIN);
  });

  it("keeps the name inside, behind the tip towards the middle", () => {
    const a = edgeArrow({ x: 2000, y: 2000, behind: false }, free, { labelWidth: 160, labelHeight: 20 })!;
    expect(a.labelX + 80).toBeLessThanOrEqual(800 - EDGE_MARGIN + 1e-6);
    expect(a.labelY + 10).toBeLessThanOrEqual(600 - EDGE_MARGIN + 1e-6);
    expect(a.labelX).toBeLessThan(a.x);
    const top = edgeArrow({ x: 400, y: -500, behind: false }, free, { labelWidth: 100, labelHeight: 20 })!;
    expect(top.labelY).toBeGreaterThan(top.y);
    expect(top.labelX).toBeCloseTo(top.x);
  });

  it("keeps a free part of at least a share of the canvas, wherever the panels are", () => {
    expect(freeRect(1000, 800, { left: 0, top: 0, right: 0, bottom: 0 })).toEqual({ x0: 0, y0: 0, x1: 1000, y1: 800 });
    expect(freeRect(1000, 800, { left: 0, top: 50, right: 340, bottom: 0 })).toEqual({ x0: 0, y0: 50, x1: 660, y1: 800 });
    const squeezed = freeRect(1000, 800, { left: 500, top: 0, right: 450, bottom: 0 });
    expect(squeezed.x1 - squeezed.x0).toBeCloseTo(400);
    expect(squeezed.x0).toBeGreaterThanOrEqual(0);
    expect(squeezed.x1).toBeLessThanOrEqual(1000);
  });
});

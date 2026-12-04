import { describe, expect, it } from "vitest";
import { buildLandScene, pieceParts } from "../src/render/land-scene.js";
import { inBox, type Box } from "../src/render/land-rects.js";
import { SurfaceFlag } from "../src/render/landscape.js";
import { BAND_GAP, wayBands } from "../src/render/way-bands.js";
import { pieceBox, wayAt, wayBoxes, WayKind, type Way, type WayPiece } from "../src/render/ways.js";
import { sampleCity } from "./helpers.js";

/** A dry road along an axis-parallel path; corners capped as `cityWays` does. */
function road(path: [number, number][], width = 6, from = 1, to = 2, kind: WayKind = WayKind.Road, wet = false): Way {
  const pieces: WayPiece[] = [];
  for (let s = 0; s + 1 < path.length; s++) {
    const [ax, az] = path[s]!;
    const [bx, bz] = path[s + 1]!;
    pieces.push({ ax, az, bx, bz, wet, capA: s > 0, capB: s + 2 < path.length });
  }
  return { kind, flags: 0, width, from, to, ref: 0, path, pieces };
}

const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.z0 < b.z1 - 1e-6 && b.z0 < a.z1 - 1e-6;

describe("bands of parallel ways: one wide street", () => {
  it("paves the strip between two ways 10 m apart, half to each, and opens the sides that face each other", () => {
    const ways = [road([[0, 0], [100, 0]]), road([[0, 10], [100, 10]], 6, 3, 4)];
    const { fills, open } = wayBands(ways);
    expect(fills.map((f) => [f.way, f.box.z0, f.box.z1, f.box.x0, f.box.x1, f.towards])).toEqual([
      [0, 3, 5, 0, 100, "low"],
      [1, 5, 7, 0, 100, "high"],
    ]);
    expect(open[0]![0]).toEqual({ low: [], high: [[0, 100]] });
    expect(open[1]![0]).toEqual({ low: [[0, 100]], high: [] });
    // A click on the strip finds the way beside it.
    const index = wayBoxes(ways, { fills, open });
    expect(wayAt(index, 50, 4)).toBe(0);
    expect(wayAt(index, 50, 6)).toBe(1);
  });

  it("leaves ways further apart than the gap, and two parts of one way, as they are", () => {
    expect(wayBands([road([[0, 0], [100, 0]]), road([[0, 6 + BAND_GAP + 0.5], [100, 6 + BAND_GAP + 0.5]])]).fills).toEqual([]);
    const u = wayBands([road([[0, 0], [100, 0], [100, 10], [0, 10]])]);
    expect(u.fills).toEqual([]);
    expect(u.open[0]!.every((o) => o === undefined)).toBe(true);
  });

  it("opens only the stretch the ways share, and draws one street where they lie on each other", () => {
    const { fills, open } = wayBands([road([[0, 0], [100, 0]]), road([[40, 2], [160, 2]], 6, 3, 4)]);
    expect(fills).toEqual([]);
    expect(open[0]![0]).toEqual({ low: [], high: [[40, 100]] });
    expect(open[1]![0]).toEqual({ low: [[40, 100]], high: [] });
    expect(pieceParts(pieceBox({ ax: 0, az: 0, bx: 100, bz: 0, wet: false, capA: false, capB: false }, 6), true, open[0]![0])).toEqual([
      { s0: 0, s1: 40, flags: 0 },
      { s0: 40, s1: 100, flags: SurfaceFlag.OpenHigh },
    ]);
  });

  it("fills the corner where two ways of a band turn together, and nothing of either way", () => {
    const inner = road([[0, 0], [100, 0], [100, 100]]);
    const outer = road([[0, -10], [110, -10], [110, 100]], 6, 3, 4);
    const ways = [inner, outer];
    const { fills, open } = wayBands(ways);
    // The square between the ends of the two fills is paved.
    for (const [x, z] of [[104, -4], [106, -6], [104, -6], [106, -4], [50, -5], [105, 50]] as const) expect(fills.some((f) => inBox(f.box, x, z)), `${x},${z}`).toBe(true);
    for (const f of fills) for (const w of ways) for (const p of w.pieces) expect(overlaps(f.box, pieceBox(p, w.width))).toBe(false);
    // The outer way opens its side to the corner too: up to the inner edge of its other leg.
    expect(open[1]![0]!.high).toEqual([[0, 107]]);
    expect(open[1]![1]!.low).toEqual([[-7, 100]]);
  });

  it("paves the water between two bridges side by side as deck, and the scene of S keeps its rules", () => {
    const { fills } = wayBands([road([[0, 0], [60, 0]], 6, 1, 2, WayKind.Bridge, true), road([[0, 10], [60, 10]], 6, 3, 4, WayKind.Bridge, true)]);
    expect(fills.every((f) => f.wet)).toBe(true);

    const S = sampleCity("S");
    const scene = buildLandScene(S)!;
    const bands = wayBands(scene.ways);
    expect(bands.fills.length).toBeGreaterThan(0);
    for (const f of bands.fills) {
      // A fill never lies on its own way or on the way across from it, and a click on it finds a way of the band or one on top.
      for (const way of [f.way, f.partner]) {
        const w = scene.ways[way]!;
        for (const p of w.pieces) expect(overlaps(f.box, pieceBox(p, w.width))).toBe(false);
      }
      const cx = (f.box.x0 + f.box.x1) / 2;
      const cz = (f.box.z0 + f.box.z1) / 2;
      expect(wayAt(scene.wayIndex, cx, cz)).toBeGreaterThanOrEqual(f.way);
    }
    // Fills are painted: more surfaces than pieces of ways and ground alone would give.
    expect(scene.surfaces.count).toBeGreaterThan(bands.fills.length);
  });
});

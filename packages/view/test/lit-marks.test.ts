// The marks over the few buildings a lens lights in the 3D city (`render/lit-marks.ts`), without GPU: which buildings
// get one, in which order they win a place, how a mark fades as its building grows and as another mark comes close.
import { describe, expect, it } from "vitest";
import { NodeKind } from "@codecivitas/core";
import { litMinPx, LIT_FEW_MIN_PX, LIT_MIN_PX } from "../src/render/flat/flat-scene.js";
import {
  fewLit,
  LIT_FEW,
  LIT_MARK,
  LIT_MARK_LEAST,
  LIT_ROOM_FREE,
  litMarks,
  litMarkShow,
  litSilhouette,
  marksFew,
} from "../src/render/lit-marks.js";
import { NodeState } from "../src/render/types.js";

/** A row of buildings 10 m apart: node i stands at x = 10 i, is `side` wide and deep and `height(i)` tall. */
function row(count: number, height: (i: number) => number = () => 3, side = 4) {
  const lot = new Float32Array(count * 4);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    lot.set([10 * i, 0, side, side], i * 4);
    heights[i] = height(i);
  }
  return { lot, heights, kind: new Uint8Array(count).fill(NodeKind.Building) };
}

describe("the few buildings a lens lights", () => {
  it("counts lit buildings only: highlighted, neither dimmed nor hidden, and no districts", () => {
    const kind = Uint8Array.from([NodeKind.District, NodeKind.Building, NodeKind.Building, NodeKind.Building, NodeKind.Building]);
    const states = Uint8Array.from([NodeState.Highlighted, NodeState.Highlighted, NodeState.Highlighted | NodeState.Dimmed, NodeState.Highlighted | NodeState.Hidden, NodeState.Highlighted | NodeState.Hatched]);
    expect(fewLit(states, kind)).toEqual([1, 4]);
    expect(fewLit(states, kind, 1)).toBe(null);
    expect(fewLit(null, kind)).toBe(null);
    expect(fewLit(new Uint8Array(5), kind)).toBe(null);
  });

  it("agrees with the 2D map on what few is", () => {
    const kind = new Uint8Array(LIT_FEW + 1).fill(NodeKind.Building);
    const states = new Uint8Array(LIT_FEW + 1).fill(NodeState.Highlighted);
    expect(fewLit(states, kind)).toBe(null);
    expect(litMinPx(states, kind)).toBe(LIT_MIN_PX);
    states[0] = 0;
    expect(fewLit(states, kind)).toHaveLength(LIT_FEW);
    expect(litMinPx(states, kind)).toBe(LIT_FEW_MIN_PX);
  });

  it("marks at most an eighth of a city, a dozen in a small one, and never more than the map's few", () => {
    expect(marksFew(40)).toBe(LIT_MARK_LEAST);
    expect(marksFew(270)).toBe(33);
    expect(marksFew(20_000)).toBe(LIT_FEW);
    // 33 routes in a solution of 270 types are marked; a lens that lights a quarter of it reads as an area.
    const { lot, heights, kind } = row(270);
    const states = new Uint8Array(270);
    for (let i = 0; i < 33; i++) states[i * 8] = NodeState.Highlighted;
    expect(litMarks(states, kind, lot, heights, 270)).toHaveLength(33);
    for (let i = 0; i < 68; i++) states[i * 4] = NodeState.Highlighted;
    expect(litMarks(states, kind, lot, heights, 270)).toEqual([]);
  });
});

describe("the marks", () => {
  it("are hollow for a doubt, leave the selected building out, and put a plain statement and the smaller building first", () => {
    const { lot, heights, kind } = row(6, (i) => [3, 30, 3, 3, 3, 12][i]!);
    const states = Uint8Array.from([
      NodeState.Highlighted | NodeState.Hatched,
      NodeState.Highlighted,
      NodeState.Highlighted | NodeState.Selected,
      0,
      NodeState.Highlighted | NodeState.Dotted,
      NodeState.Highlighted,
    ]);
    const marks = litMarks(states, kind, lot, heights, 6);
    expect(marks.map((m) => [m.node, m.hollow])).toEqual([[5, false], [1, false], [0, true], [4, true]]);
    expect(marks[0]!.size).toBeCloseTo(litSilhouette(4, 4, 12), 9);
  });

  it("know how far the nearest mark before them is, so they never grow into each other", () => {
    const { lot, heights, kind } = row(5);
    const states = new Uint8Array(5).fill(NodeState.Highlighted);
    const marks = litMarks(states, kind, lot, heights, 5);
    // The same size: in node order. The first has all the room; each next one stands 10 m from the one before.
    expect(marks.map((m) => m.node)).toEqual([0, 1, 2, 3, 4]);
    expect(marks[0]!.room).toBe(LIT_ROOM_FREE);
    expect(marks.slice(1).map((m) => m.room)).toEqual([10, 10, 10, 10]);
    // From afar (0.5 px per metre: 5 px between neighbours) only the first shows; from close by all of them do.
    expect(marks.map((m) => litMarkShow(2, m.room * 0.5))).toEqual([1, 0, 0, 0, 0]);
    expect(marks.map((m) => litMarkShow(2, m.room * 2))).toEqual([1, 1, 1, 1, 1]);
  });

  it("show over a tiny building and fade softly as it grows on screen", () => {
    expect(litMarkShow(1)).toBe(1);
    expect(litMarkShow(LIT_MARK.from)).toBe(1);
    expect(litMarkShow(LIT_MARK.to)).toBe(0);
    expect(litMarkShow(500)).toBe(0);
    let before = 1;
    for (let px = LIT_MARK.from; px <= LIT_MARK.to; px += 0.25) {
      const now = litMarkShow(px);
      // No step a frame could flicker on.
      expect(before - now).toBeGreaterThanOrEqual(0);
      expect(before - now).toBeLessThan(0.08);
      before = now;
    }
    // Room: gone below three quarters of it, all there from it on.
    expect(litMarkShow(1, LIT_MARK.room * 0.75)).toBe(0);
    expect(litMarkShow(1, LIT_MARK.room)).toBe(1);
  });

  it("measure a building as it reads from afar: a thin tower counts by its height, a flat hall by its width", () => {
    expect(litSilhouette(4, 4, 4)).toBeCloseTo(4, 9);
    expect(litSilhouette(4, 4, 64)).toBeCloseTo(16, 9);
    expect(litSilhouette(40, 10, 2)).toBeCloseTo(20, 9);
    expect(litSilhouette(10, 40, 2)).toBeCloseTo(litSilhouette(40, 10, 2), 9);
  });
});

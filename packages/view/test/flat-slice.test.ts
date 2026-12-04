import { describe, expect, it } from "vitest";
import {
  sliceChunk,
  WORLD_SLICE_MIN_MS,
  WORLD_SLICE_MS,
  WORLD_SLICE_REST_MS,
  WORLD_SLICE_SHARED_MS,
  worldSliceMs,
} from "../src/render/flat/flat-slice.js";

describe("painting a picture of the map in slices", () => {
  it("paints as many units as fit into the time left before it looks at the clock again", () => {
    // 0.1 ms a unit, 4 ms: the first part takes half of the time, later ones nearly all that is left.
    expect(sliceChunk(0.1, 4, true, 1, 1000, 0.3)).toBe(20);
    expect(sliceChunk(0.1, 2, false, 1, 1000, 0.3)).toBe(17);
    // Between the fewest and the most.
    expect(sliceChunk(0.000001, 4, true, 1, 1000, 0.3)).toBe(1000);
    expect(sliceChunk(0.1, 4, true, 50, 1000, 0.3)).toBe(50);
    // The first part of a frame is always painted, so a picture gets finished even where a unit costs more than the
    // frame, or the time is used up before it starts.
    expect(sliceChunk(30, 4, true, 1, 1000, 0.3)).toBe(1);
    expect(sliceChunk(0.1, 0, true, 1, 1000, 0.3)).toBe(1);
    expect(sliceChunk(0.1, -2, true, 1, 1000, 0.3)).toBe(1);
    expect(sliceChunk(0.1, Number.NaN, true, 1, 1000, 0.3)).toBe(1);
    // After it the frame ends when the fewest no longer fit.
    expect(sliceChunk(30, 4, false, 1, 1000, 0.3)).toBe(0);
    expect(sliceChunk(0.1, 0, false, 1, 1000, 0.3)).toBe(0);
    expect(sliceChunk(0.1, 0.1, false, 1, 1000, 0.3)).toBe(0);
    expect(sliceChunk(0.1, 0.4, false, 8, 1000, 0.3)).toBe(0);
    // A clock that has not moved says nothing: the guess, not everything at once.
    expect(sliceChunk(0, 3, false, 1, 1000, 0.3)).toBe(8);
    expect(sliceChunk(Number.NaN, 3, false, 1, 1000, 0.3)).toBe(8);
    expect(sliceChunk(-1, 3, false, 1, 1000, 0.3)).toBe(8);
    expect(sliceChunk(Number.POSITIVE_INFINITY, 3, false, 1, 1000, 0.3)).toBe(8);
  });

  it("gives ground and buildings a few milliseconds of a moving frame, more at rest", () => {
    expect(worldSliceMs(false, 0, false)).toBe(WORLD_SLICE_REST_MS);
    expect(worldSliceMs(false, 30, true)).toBe(WORLD_SLICE_REST_MS);
    expect(worldSliceMs(true, 0, false)).toBe(WORLD_SLICE_MS);
    expect(worldSliceMs(true, Number.NaN, false)).toBe(WORLD_SLICE_MS);
    // While a picture of the arcs is painted in the same frames, the arcs get the larger share.
    expect(worldSliceMs(true, 0, true)).toBe(WORLD_SLICE_SHARED_MS);
    expect(WORLD_SLICE_SHARED_MS).toBeLessThan(WORLD_SLICE_MS);
    // Painted ahead while the frame paints ground and buildings itself: what that left, never less than the least.
    expect(worldSliceMs(true, 6, false)).toBe(WORLD_SLICE_MS);
    expect(worldSliceMs(true, 7.5, false)).toBe(2.5);
    expect(worldSliceMs(true, 7.5, true)).toBe(2.5);
    expect(worldSliceMs(true, 9, false)).toBe(WORLD_SLICE_MIN_MS);
    expect(worldSliceMs(true, 50, true)).toBe(WORLD_SLICE_MIN_MS);
    let last = worldSliceMs(true, 0, false);
    for (let painted = 0; painted <= 20; painted += 0.5) {
      const ms = worldSliceMs(true, painted, false);
      expect(ms).toBeLessThanOrEqual(last);
      expect(ms).toBeGreaterThanOrEqual(WORLD_SLICE_MIN_MS);
      last = ms;
    }
  });
});

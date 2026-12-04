import { describe, expect, it } from "vitest";
import {
  ARC_CHUNK_MAX,
  ARC_CHUNK_MIN,
  ARC_CURVE_MS,
  ARC_LAYER_FROM_MS,
  ARC_LAYER_MARGIN,
  ARC_LAYER_PIXELS_MAX,
  ARC_LAYER_UNTIL_MS,
  ARC_LAYER_ZOOM_MARGIN,
  ARC_SLICE_MIN_MS,
  ARC_SLICE_MS,
  ARC_SLICE_REST_MS,
  arcChunk,
  arcLayerSize,
  arcLayerState,
  arcLayerWanted,
  arcSliceMs,
  arcSlicePart,
  ARC_FINE_MS,
  ARC_LEAD_MS,
  draftWidth,
  thinRunWidth,
} from "../src/render/flat/flat-arc-layer.js";
import type { FlatPose, FlatSnapshot } from "../src/render/flat/flat-camera.js";

describe("the arcs of the map as a picture", () => {
  it("is used when stroking them costs too much for every frame, and does not flip at the threshold", () => {
    expect(arcLayerWanted(false, 0)).toBe(false);
    expect(arcLayerWanted(false, ARC_LAYER_FROM_MS)).toBe(false);
    expect(arcLayerWanted(false, ARC_LAYER_FROM_MS + 0.1)).toBe(true);
    // Once on it stays on down to the lower threshold.
    expect(arcLayerWanted(true, ARC_LAYER_FROM_MS - 1)).toBe(true);
    expect(arcLayerWanted(true, ARC_LAYER_UNTIL_MS)).toBe(true);
    expect(arcLayerWanted(true, ARC_LAYER_UNTIL_MS - 0.1)).toBe(false);
    // A cost that is no number changes nothing.
    expect(arcLayerWanted(true, Number.NaN)).toBe(true);
    expect(arcLayerWanted(false, Number.NaN)).toBe(false);
    // Before anything was measured: the arcs of a lens (at most 110) are stroked, a tangle is a picture.
    expect(arcLayerWanted(false, 110 * ARC_CURVE_MS)).toBe(false);
    expect(arcLayerWanted(false, 2000 * ARC_CURVE_MS)).toBe(true);
  });

  it("has a margin around the screen, within its pixels", () => {
    const s = arcLayerSize(1280, 800, 1);
    expect(s).toEqual({ marginX: 320, marginY: 200, ratio: 1, pixelWidth: 1920, pixelHeight: 1200 });
    // The margin is a whole number of pixels of the picture at every ratio, so it lies pixel on pixel.
    for (const ratio of [1, 1.25, 1.5, 1.75, 2]) {
      const p = arcLayerSize(1237, 733, ratio);
      expect(p.ratio).toBe(ratio);
      expect(Number.isInteger(Math.round(p.marginX * ratio * 1e6) / 1e6)).toBe(true);
      expect(Number.isInteger(Math.round(p.marginY * ratio * 1e6) / 1e6)).toBe(true);
      expect(p.pixelWidth).toBe(Math.round(1237 * ratio) + 2 * Math.round(p.marginX * ratio));
      expect(p.pixelHeight).toBe(Math.round(733 * ratio) + 2 * Math.round(p.marginY * ratio));
      expect(p.marginX / 1237).toBeCloseTo(ARC_LAYER_MARGIN, 2);
    }
    // A large screen: a smaller margin first.
    const large = arcLayerSize(2560, 1440, 1.5);
    expect(large.ratio).toBe(1.5);
    expect(large.marginX / 2560).toBeLessThan(ARC_LAYER_MARGIN);
    expect(large.marginX).toBeGreaterThan(0);
    expect(large.pixelWidth * large.pixelHeight).toBeLessThanOrEqual(ARC_LAYER_PIXELS_MAX * 1.01);
    // One whose pixels alone are too many: no margin and a coarser picture.
    const huge = arcLayerSize(3840, 2160, 2);
    expect(huge.marginX).toBe(0);
    expect(huge.marginY).toBe(0);
    expect(huge.ratio).toBeLessThan(2);
    expect(huge.pixelWidth * huge.pixelHeight).toBeLessThanOrEqual(ARC_LAYER_PIXELS_MAX * 1.01);
    // Nonsense in: a picture of some size out.
    const odd = arcLayerSize(0, -5, Number.NaN, Number.NaN);
    expect(odd.ratio).toBe(1);
    expect(odd.pixelWidth).toBeGreaterThanOrEqual(1);
    expect(odd.pixelHeight).toBeGreaterThanOrEqual(1);
    // While the scale changes the margin is small: less than half the pixels to paint.
    const quick = arcLayerSize(1280, 800, 1, ARC_LAYER_ZOOM_MARGIN);
    expect(quick.marginX).toBe(Math.round(1280 * ARC_LAYER_ZOOM_MARGIN));
    expect(quick.pixelWidth * quick.pixelHeight).toBeLessThan(s.pixelWidth * s.pixelHeight * 0.65);
    expect(arcLayerSize(1280, 800, 1, 0)).toEqual({ marginX: 0, marginY: 0, ratio: 1, pixelWidth: 1280, pixelHeight: 800 });
    // A smaller limit of pixels, as a test sets it.
    expect(arcLayerSize(1280, 800, 1, ARC_LAYER_MARGIN, 1_100_000).marginX).toBeLessThan(40);
  });

  it("drafts every arc one pixel of the picture wide while the scale changes", () => {
    expect(draftWidth(1)).toBe(1);
    expect(draftWidth(2)).toBe(0.5);
    expect(draftWidth(1.25)).toBeCloseTo(0.8, 9);
    expect(draftWidth(0)).toBe(1);
    expect(draftWidth(Number.NaN)).toBe(1);
  });

  it("serves a pose while it is sharp there and the screen lies within the inner half of its margin", () => {
    const pose: FlatPose = { x: 500, z: 300, scale: 2 };
    const layer: FlatSnapshot = { pose, width: 1280, height: 800, marginX: 320, marginY: 200 };
    const own = arcLayerState(layer, pose, 1280, 800);
    expect(own).toMatchObject({ a: 1, e: -320, f: -200, sharp: true, covers: true, fresh: true });
    // Moved by less than half the margin: shifted, still fresh. A metre is two pixels here.
    const near = arcLayerState(layer, { x: 500 + 70, z: 300 - 40, scale: 2 }, 1280, 800);
    expect(near).toMatchObject({ sharp: true, covers: true, fresh: true });
    expect(near.e).toBeCloseTo(-320 - 140, 9);
    expect(near.f).toBeCloseTo(-200 + 80, 9);
    // Beyond half the margin it still covers the screen, but its successor is due.
    const far = arcLayerState(layer, { x: 500 + 100, z: 300, scale: 2 }, 1280, 800);
    expect(far).toMatchObject({ sharp: true, covers: true, fresh: false });
    // Beyond the margin it no longer covers.
    const gone = arcLayerState(layer, { x: 500 + 200, z: 300, scale: 2 }, 1280, 800);
    expect(gone).toMatchObject({ sharp: true, covers: false, fresh: false });
    // Another scale: shown scaled, never fresh. Zoomed in it covers, zoomed far out it does not.
    const closer = arcLayerState(layer, { x: 500, z: 300, scale: 2.4 }, 1280, 800);
    expect(closer).toMatchObject({ sharp: false, covers: true, fresh: false });
    expect(closer.a).toBeCloseTo(1.2, 9);
    const wider = arcLayerState(layer, { x: 500, z: 300, scale: 1 }, 1280, 800);
    expect(wider).toMatchObject({ sharp: false, covers: false, fresh: false });
    // The middle of the screen stays the middle under every scale.
    expect(closer.e + (1280 / 2 + 320) * closer.a).toBeCloseTo(640, 9);
    expect(wider.f + (800 / 2 + 200) * wider.a).toBeCloseTo(400, 9);
    // A picture for another screen size does not cover.
    expect(arcLayerState(layer, pose, 1000, 800).covers).toBe(false);
    // Without a margin (a very large screen) it is fresh at its own pose only.
    const tight: FlatSnapshot = { pose, width: 1280, height: 800, marginX: 0, marginY: 0 };
    expect(arcLayerState(tight, pose, 1280, 800).fresh).toBe(true);
    expect(arcLayerState(tight, { x: 501, z: 300, scale: 2 }, 1280, 800).fresh).toBe(false);
  });

  it("gives a moving map a few milliseconds per frame for the next picture, a resting one more", () => {
    expect(arcSliceMs(false, 0)).toBe(ARC_SLICE_REST_MS);
    expect(arcSliceMs(true, 0)).toBe(ARC_SLICE_MS);
    expect(arcSliceMs(true, Number.NaN)).toBe(ARC_SLICE_MS);
    // What ground and buildings took of the frame comes first: painting them, or painting on at their picture.
    expect(arcSliceMs(true, 3)).toBe(4.5);
    expect(arcSliceMs(true, 4)).toBe(3.5);
    expect(arcSliceMs(true, 9)).toBe(ARC_SLICE_MIN_MS);
    expect(arcSliceMs(true, 40)).toBe(ARC_SLICE_MIN_MS);
    // At rest too, with more room: both pictures painted in one frame stay under a frame and a half.
    expect(arcSliceMs(false, 10)).toBe(4);
    expect(arcSliceMs(false, 50)).toBe(ARC_SLICE_MIN_MS);
    let last = arcSliceMs(true, 0);
    for (let world = 0; world <= 20; world += 0.5) {
      const ms = arcSliceMs(true, world);
      expect(ms).toBeLessThanOrEqual(last);
      expect(ms).toBeGreaterThanOrEqual(ARC_SLICE_MIN_MS);
      last = ms;
    }
  });

  it("strokes as many curves as fit into the time left before it looks at the clock again", () => {
    // 10 µs a curve, 5 ms: the first part takes half of the time, later ones nearly all that is left.
    expect(arcChunk(0.01, 5, true)).toBe(250);
    expect(arcChunk(0.01, 2, false)).toBe(170);
    // Never more at once than the most, whatever the clock says.
    expect(arcChunk(0.000001, 5, true)).toBe(ARC_CHUNK_MAX);
    // A frame always strokes something, so the picture gets finished even where a curve costs more than the frame.
    expect(arcChunk(10, 5, true)).toBe(ARC_CHUNK_MIN);
    expect(arcChunk(0.01, 0, true)).toBe(ARC_CHUNK_MIN);
    expect(arcChunk(0.01, -3, true)).toBe(ARC_CHUNK_MIN);
    // After that it ends when the fewest no longer fit.
    expect(arcChunk(10, 5, false)).toBe(0);
    expect(arcChunk(0.01, 0, false)).toBe(0);
    expect(arcChunk(0.01, 0.03, false)).toBe(0);
    // A clock that did not move says nothing: the guess, not everything at once (`sliceChunk`).
    const guessed = arcChunk(0, 5, false);
    expect(guessed).toBe(Math.floor((5 * 0.85) / ARC_CURVE_MS));
    expect(arcChunk(Number.NaN, 5, false)).toBe(guessed);
    expect(arcChunk(Number.POSITIVE_INFINITY, 5, false)).toBe(guessed);
  });

  it("ends a part of a picture where the fine arcs end, and counts each kind at its own cost", () => {
    // 1800 fine arcs, then 200 drawn in full. Nothing stroked yet: the guess for a fine one, up to the last of them.
    expect(arcSlicePart(0, 1800, 2000, 0, 0, ARC_FINE_MS, ARC_LEAD_MS)).toEqual({ limit: 1800, curveMs: ARC_FINE_MS });
    // Among the fine ones: what they cost so far in this picture.
    expect(arcSlicePart(900, 1800, 2000, 4.5, 0, ARC_FINE_MS, ARC_LEAD_MS)).toEqual({ limit: 1800, curveMs: 0.005 });
    // At the change the cheap fine ones say nothing about the others: the guess for one drawn in full, far higher.
    const first = arcSlicePart(1800, 1800, 2000, 9, 0, ARC_FINE_MS, ARC_LEAD_MS);
    expect(first).toEqual({ limit: 2000, curveMs: ARC_LEAD_MS });
    expect(arcChunk(first.curveMs, 4, false)).toBeLessThan(20);
    expect(arcChunk(9 / 1800, 4, false)).toBeGreaterThan(200);
    // Then what those cost so far.
    expect(arcSlicePart(1850, 1800, 2000, 9, 10, ARC_FINE_MS, ARC_LEAD_MS)).toEqual({ limit: 2000, curveMs: 0.2 });
    // No fine ones (up to 200 arcs): one kind, as before.
    expect(arcSlicePart(0, 0, 110, 0, 0, ARC_FINE_MS, 0.07)).toEqual({ limit: 110, curveMs: 0.07 });
    expect(arcSlicePart(50, 0, 110, 0, 4, ARC_FINE_MS, 0.07)).toEqual({ limit: 110, curveMs: 0.08 });
    // A clock that did not move says nothing: the guess.
    expect(arcSlicePart(900, 1800, 2000, 0, 0, ARC_FINE_MS, ARC_LEAD_MS).curveMs).toBe(ARC_FINE_MS);
    expect(arcSlicePart(1850, 1800, 2000, 9, 0, ARC_FINE_MS, ARC_LEAD_MS).curveMs).toBe(ARC_LEAD_MS);
  });

  it("draws the fine arcs among very many one pixel of the screen wide, where that is not much thinner", () => {
    expect(thinRunWidth(1)).toBe(1);
    expect(thinRunWidth(1.25)).toBeCloseTo(0.8, 9);
    expect(thinRunWidth(1.5)).toBeCloseTo(2 / 3, 9);
    // On a screen of two pixels per CSS pixel one of them would be half the rule's width: left as it is.
    expect(thinRunWidth(2)).toBe(0);
    expect(thinRunWidth(0)).toBe(0);
    expect(thinRunWidth(Number.NaN)).toBe(0);
  });
});

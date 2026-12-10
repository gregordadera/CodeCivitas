// The widths the label atlas keeps of measured texts: dropped for a new city, bounded across cities, and the same
// width again after they were dropped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlyphAtlas, MEASURED_MAX } from "../src/render/three/glyph-atlas.js";

/** A 2D canvas that measures every character 16 px wide and draws nothing (empty glyphs, no pixels to read). */
function fakeDocument() {
  const ctx = {
    font: "",
    textBaseline: "",
    textAlign: "",
    fillStyle: "",
    measureText: (ch: string) => ({ width: ch === "W" ? 24 : 16, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 }),
  };
  return { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
}

describe("glyph atlas widths", () => {
  beforeEach(() => vi.stubGlobal("document", fakeDocument()));
  afterEach(() => vi.unstubAllGlobals());

  it("forgets the widths of the city before and measures the same again", () => {
    const atlas = new GlyphAtlas();
    const before = atlas.measure("OrderService");
    atlas.measure("Wallet");
    expect(atlas.measuredCount).toBe(2);
    atlas.forgetWidths();
    expect(atlas.measuredCount).toBe(0);
    expect(atlas.measure("OrderService")).toBe(before);
    expect(atlas.measure("Wallet")).toBe(24 / 32 + (5 * 16) / 32);
  });

  it("keeps at most MEASURED_MAX widths however many names are measured", () => {
    const atlas = new GlyphAtlas();
    const first = atlas.measure("Name0");
    for (let i = 1; i < MEASURED_MAX + 10; i++) atlas.measure(`Name${i}`);
    expect(atlas.measuredCount).toBeLessThanOrEqual(MEASURED_MAX);
    expect(atlas.measuredCount).toBeGreaterThan(0);
    expect(atlas.measure("Name0")).toBe(first);
  });
});

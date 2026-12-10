/**
 * Width grips for the keyboard (V9d): the keys of a grip, the widths it may set, and that the panel and the code use it.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CODE_MIN,
  codeWidthRange,
  PANEL_MAX,
  PANEL_WIDTH,
  panelWidthFor,
  panelWidthRange,
  RAIL_WIDTH,
  zones,
} from "../src/ui/cockpit.js";
import { SPLITTER_BIG_STEP, SPLITTER_STEP, splitterKey } from "../src/ui/splitter-keys.js";
import { readWindowSource } from "./window-source.js";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("the keys of a grip", () => {
  const range = { now: 400, min: 300, max: 560 };

  it("move the grip the way the arrow points: → widens a pane left of it, ← one right of it", () => {
    expect(splitterKey({ key: "ArrowRight" }, range, "before")).toBe(400 + SPLITTER_STEP);
    expect(splitterKey({ key: "ArrowLeft" }, range, "before")).toBe(400 - SPLITTER_STEP);
    expect(splitterKey({ key: "ArrowLeft" }, range, "after")).toBe(400 + SPLITTER_STEP);
    expect(splitterKey({ key: "ArrowRight" }, range, "after")).toBe(400 - SPLITTER_STEP);
  });

  it("take a large step with Shift", () => {
    expect(splitterKey({ key: "ArrowRight", shift: true }, range, "before")).toBe(400 + SPLITTER_BIG_STEP);
    expect(splitterKey({ key: "ArrowRight", shift: true }, range, "after")).toBe(400 - SPLITTER_BIG_STEP);
  });

  it("give the pane its least width with Home and its greatest with End", () => {
    expect(splitterKey({ key: "Home" }, range, "before")).toBe(300);
    expect(splitterKey({ key: "End" }, range, "before")).toBe(560);
    expect(splitterKey({ key: "Home" }, range, "after")).toBe(300);
    expect(splitterKey({ key: "End" }, range, "after")).toBe(560);
  });

  it("stop at the edges", () => {
    expect(splitterKey({ key: "ArrowRight", shift: true }, { now: 540, min: 300, max: 560 }, "before")).toBe(560);
    expect(splitterKey({ key: "ArrowLeft" }, { now: 300, min: 300, max: 560 }, "before")).toBe(300);
    // A pane wider than it may be now (the window got narrower) comes back into its range.
    expect(splitterKey({ key: "ArrowRight" }, { now: 700, min: 300, max: 560 }, "before")).toBe(560);
  });

  it("leave every other key to the window", () => {
    for (const key of ["ArrowUp", "ArrowDown", "Enter", " ", "Tab", "Escape", "c", "PageUp"]) expect(splitterKey({ key }, range, "before")).toBeNull();
    expect(splitterKey({ key: "ArrowRight", ctrl: true }, range, "before")).toBeNull();
    expect(splitterKey({ key: "Home", alt: true }, range, "before")).toBeNull();
    expect(splitterKey({ key: "End", meta: true }, range, "before")).toBeNull();
  });
});

describe("the widths a grip may set", () => {
  it("are those of a dragged panel: its default up to PANEL_MAX or half of what is right of the bar", () => {
    expect(panelWidthRange("wide", 1600, null)).toEqual({ now: PANEL_WIDTH.wide, min: PANEL_WIDTH.wide, max: PANEL_MAX });
    expect(panelWidthRange("wide", 1600, 450)).toEqual({ now: 450, min: PANEL_WIDTH.wide, max: PANEL_MAX });
    const medium = panelWidthRange("medium", 900, null);
    expect(medium).toEqual({ now: PANEL_WIDTH.medium, min: PANEL_WIDTH.medium, max: Math.round((900 - RAIL_WIDTH) / 2) });
    expect(panelWidthFor("medium", 900, medium.max)).toBe(medium.max);
  });

  it("are one width in a narrow window, which has no grip", () => {
    expect(panelWidthRange("narrow", 375, null)).toEqual({ now: 375, min: 375, max: 375 });
  });

  it("of the code are what the layout lays out: the city keeps its room beside the column", () => {
    const room = { width: 1600, height: 900, panel: true, panelWidth: 356, code: true };
    const { max } = codeWidthRange(1600 - RAIL_WIDTH - 356);
    expect(zones({ ...room, codeWidth: max }).code!.width).toBe(max);
    expect(zones({ ...room, codeWidth: max + 50 }).code!.width).toBe(max);
    expect(codeWidthRange(1600 - RAIL_WIDTH - 356).min).toBe(CODE_MIN);
    expect(codeWidthRange(500)).toEqual({ min: CODE_MIN, max: CODE_MIN });
  });
});

describe("the grips of the window", () => {
  const splitter = read("../src/ui/splitter.ts");

  it("are separators with a name and a value, a Tab stop each, no longer hidden from a screen reader", () => {
    expect(splitter).toContain('grip.removeAttribute("aria-hidden");');
    expect(splitter).toContain('grip.setAttribute("role", "separator");');
    expect(splitter).toContain('grip.setAttribute("aria-orientation", "vertical");');
    expect(splitter).toContain("grip.tabIndex = 0;");
    for (const a of ["aria-label", "aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"]) expect(splitter).toContain(`grip.setAttribute("${a}"`);
  });

  it("stop the keys they take, so Home does not frame the city and the arrows do not drive", () => {
    expect(splitter).toMatch(/if \(width === null\) return;\s+(?:\/\/[^\n]*\n\s+)*e\.preventDefault\(\);\s+e\.stopPropagation\(\);/);
  });

  it("are the panel's grip and the code's, each keeping the width where the mouse keeps it", () => {
    const windowSource = readWindowSource();
    expect(windowSource).toMatch(/widthSplitter\(grip, \{\s+name: "panel",\s+controls: "panel",\s+pane: "before",/);
    expect(windowSource).toMatch(/set: \(width\) => \{\s+panelWidth = width;\s+layoutZones\(\);\s+renderMap\(\);\s+prefs\.setItem\(PANEL_WIDTH_COOKIE, String\(width\)\);/);
    const codePanel = read("../src/ui/code-panel.ts");
    expect(codePanel).toMatch(/widthSplitter\(grip, \{\s+name: "code",/);
    expect(codePanel).toContain('pane: "after",');
    expect(codePanel).toMatch(/style\.setProperty\("--code-width", `\$\{width\}px`\);\s+this\.options\.resized\?\.\(\);\s+this\.updateAnchor\(\);\s+globalThis\.localStorage\?\.setItem\(key, String\(width\)\);/);
  });

  it("end a drag also when the browser takes the pointer, and leave touch to the drag", () => {
    // The panel's grip is tested in the window shell; the code's grip ends the same way.
    const codePanel = read("../src/ui/code-panel.ts");
    for (const type of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
      expect(codePanel).toContain(`grip.addEventListener("${type}", ${type === "pointermove" ? "move" : "up"});`);
      expect(codePanel).toContain(`grip.removeEventListener("${type}", ${type === "pointermove" ? "move" : "up"});`);
    }
    const html = read("../window/index.html");
    for (const grip of ["#panel .grip", "#code .grip"]) {
      const rule = html.slice(html.indexOf(`      ${grip} {`), html.indexOf("}", html.indexOf(`      ${grip} {`)));
      expect(rule).toContain("touch-action: none;");
    }
  });

  it("show the focus as the whole grip in the accent", () => {
    expect(read("../window/index.html")).toMatch(/#panel \.grip:focus-visible,\s+#code \.grip:focus-visible \{\s+outline: none;\s+background: var\(--accent\);\s+\}/);
  });
});

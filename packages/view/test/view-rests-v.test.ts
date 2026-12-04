import { describe, expect, it } from "vitest";
import { Flag, type CodeFacts, type ModelStatus } from "@codecivitas/core";
import { exportPartsSection, partStateWord } from "../src/app/facts-panel.js";
import type { CodeFactsSource } from "../src/app/code-facts.js";
import { shiftDigitOf, shiftLensOf, SHIFT_LENS_KEYS } from "../src/app/lens-keys.js";
import { buildCityIndex } from "../src/render/city-index.js";
import { FlatCamera } from "../src/render/flat/flat-camera.js";
import { flatSpireKeepOut, spireMark } from "../src/render/flat/flat-scene.js";
import { boxOfNodes, framePose, STEEP_POLARS, type FrameView } from "../src/render/framing.js";
import {
  HIDDEN_LIFT_MAX,
  LabelKind,
  liftedAnchor,
  liftHiddenLabels,
  placeLabels,
  selectedCandidates,
  topVisible,
  type LabelCandidate,
  type LabelView,
} from "../src/render/labels-layout.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import type { Vec3 } from "../src/render/math.js";
import { pickRay } from "../src/render/pick.js";
import { NodeState } from "../src/render/types.js";
import { setLocale } from "../src/i18n/i18n.js";
import { lensInfo } from "../src/ui/cockpit.js";
import { KEYS } from "../src/app/window-text.js";
import { diskConflictInBox } from "../src/ui/tour-edit-text.js";
import { camera, gridCity } from "./helpers.js";

const measure = (text: string) => text.length * 0.55;

function labelView(eye: Vec3, target: Vec3, width = 1280, height = 720): LabelView {
  const cam = camera(eye, target, 45, width / height);
  return { viewProjection: cam.viewProjection, eye, width, height, pixelsPerMetre: pixelsPerMetre(height, cam.fovY) };
}

describe("a tour save refused for a file changed on disk shows only the box", () => {
  const tour = { file: "intro", fileChanged: "changed" as const };
  const text = ".codecivitas/tours/intro.tour.json changed on disk since it was opened here (for example by git pull). Overwrite it …";

  it("is the box's refusal after a save to the own file without overwrite", () => {
    expect(diskConflictInBox(tour, {}, text)).toBe(true);
    expect(diskConflictInBox({ file: "intro", fileChanged: "removed" }, {}, ".codecivitas/tours/intro.tour.json was removed on disk since it was opened here.")).toBe(true);
  });

  it("leaves every other refusal to the toast", () => {
    // A save as a new file (a name taken), a save with overwrite, no save from this window.
    expect(diskConflictInBox(tour, { name: "intro-2" }, 'A saved tour "intro-2" exists already; choose another name.')).toBe(false);
    expect(diskConflictInBox(tour, { overwrite: true }, text)).toBe(false);
    expect(diskConflictInBox(tour, null, text)).toBe(false);
    // The file did not change: the box is not there.
    expect(diskConflictInBox({ file: "intro" }, {}, text)).toBe(false);
    expect(diskConflictInBox(null, {}, text)).toBe(false);
    // Another refusal while the file changed (no stations): its own words.
    expect(diskConflictInBox(tour, {}, "The tour has no stations to save (detours of the agent are not saved).")).toBe(false);
  });
});

describe("the switch Compiler diagnostics says what the model carries", () => {
  const status = { state: "ready", solution: "S.sln", way: "agent" } as unknown as ModelStatus;
  const source = (parts: { testedBy: boolean; diagnostics: boolean }, facts: Partial<CodeFacts> | null) =>
    ({ exportParts: parts, partAsked: () => null, facts: facts as CodeFacts | null }) as unknown as CodeFactsSource;
  const sw = (s: ReturnType<typeof exportPartsSection>, part: "testedBy" | "diagnostics") => s!.switches.find((x) => x.part === part)!;

  it("says 'off · in this analysis' when the agent asked for the part although the setting is off", () => {
    setLocale("en");
    const s = exportPartsSection(status, source({ testedBy: false, diagnostics: false }, { diagnostics: { buildings: [] } as unknown as CodeFacts["diagnostics"], testedBy: null }));
    expect(sw(s, "diagnostics").inModel).toBe(true);
    expect(sw(s, "diagnostics").on).toBe(false);
    expect(partStateWord(sw(s, "diagnostics"))).toBe("off · in this analysis");
    expect(sw(s, "diagnostics").title).toContain("export asked for it");
    expect(partStateWord(sw(s, "testedBy"))).toBe("off");
    setLocale("de");
    expect(partStateWord(sw(s, "diagnostics"))).toBe("aus · in dieser Analyse");
    setLocale("en");
  });

  it("says 'on · not in this analysis yet' while the analysis shown lacks a part turned on, and plain words otherwise", () => {
    setLocale("en");
    const s = exportPartsSection(status, source({ testedBy: true, diagnostics: true }, { diagnostics: null, testedBy: { cap: null, tests: 3, types: 2, members: 4 } }));
    expect(partStateWord(sw(s, "diagnostics"))).toBe("on · not in this analysis yet");
    expect(partStateWord(sw(s, "testedBy"))).toBe("on");
    // Lens data not known yet: the setting alone.
    const unknown = exportPartsSection(status, source({ testedBy: false, diagnostics: true }, null));
    expect(sw(unknown, "diagnostics").inModel).toBeNull();
    expect(partStateWord(sw(unknown, "diagnostics"))).toBe("on");
    expect(partStateWord({ on: true, waiting: true, inModel: false })).toBe("Setting it …");
  });
});

describe("Shift with a digit opens the lenses Domain, Health, Security, Effects and Wiring", () => {
  const press = (code: string, key: string, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) =>
    shiftLensOf({ code, key, shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, ...mods });

  it("goes by the key's place, on US and German layouts alike", () => {
    expect(press("Digit1", "!")).toBe("domain");
    expect(press("Digit2", "@")).toBe("health");
    expect(press("Digit2", '"')).toBe("health");
    expect(press("Digit3", "#")).toBe("security");
    expect(press("Digit3", "§")).toBe("security");
  });

  it("leaves digits, other keys and other modifiers alone", () => {
    // AZERTY: the digits need Shift; a typed digit keeps its lens of 0 to 9.
    expect(press("Digit1", "1")).toBeNull();
    expect(press("Digit1", "!", { shiftKey: false })).toBeNull();
    expect(press("Digit1", "!", { ctrlKey: true })).toBeNull();
    expect(press("Digit1", "!", { altKey: true })).toBeNull();
    // Shift+7 types "/" on a German layout, which opens the search: not taken.
    expect(press("Digit7", "/")).toBeNull();
    expect(press("KeyD", "D")).toBeNull();
  });

  it("is what the catalog and the palette show", () => {
    expect(Object.values(SHIFT_LENS_KEYS)).toEqual(["domain", "health", "security", "effects", "wiring"]);
    expect(shiftDigitOf("health")).toBe("2");
    expect(shiftDigitOf("overview")).toBeNull();
    setLocale("en");
    expect(lensInfo("domain").key).toBe("⇧1");
    expect(lensInfo("health").key).toBe("⇧2");
    expect(lensInfo("security").key).toBe("⇧3");
  });

  it("is listed whole among the keys of the settings, in both languages", () => {
    for (const locale of ["en", "de"] as const) {
      setLocale(locale);
      const row = KEYS().find(([k]) => k.startsWith(locale === "en" ? "Shift 1" : "Umschalt 1"))!;
      for (const lens of Object.values(SHIFT_LENS_KEYS)) {
        expect(row[0]).toContain(shiftDigitOf(lens)!);
        expect(row[1].toLowerCase()).toContain(lensInfo(lens).name.toLowerCase());
      }
    }
    setLocale("en");
  });
});

describe("names on the 2D map keep clear of the spires", () => {
  const { city, buildings } = gridCity();
  const node = buildings[0]![4]!;
  const o = node * 4;
  const spire = 6;
  const tall = [{ node, foot: [0, city.height[node]!, 0] as Vec3, tip: [0, city.height[node]! + spire, 0] as Vec3, spire, height: city.height[node]! }];

  it("covers the pyramid and its shadow as drawn at this scale", () => {
    const scale = 6;
    const mark = spireMark(city.lot[o]!, city.lot[o + 1]!, city.lot[o + 2]!, city.lot[o + 3]!, spire, scale, city.height[node]!)!;
    const keep = flatSpireKeepOut(tall, city, scale);
    expect(keep).toHaveLength(2);
    expect(keep[0]!.foot[0]).toBeCloseTo(mark.x - mark.r, 9);
    expect(keep[0]!.tip[0]).toBeGreaterThanOrEqual(mark.x + mark.r);
    // Hidden or too small to be drawn: nothing kept free.
    const states = new Uint8Array(city.nodeCount);
    states[node] = NodeState.Hidden;
    expect(flatSpireKeepOut(tall, city, scale, states)).toHaveLength(0);
    expect(flatSpireKeepOut(tall, city, 1e-4)).toHaveLength(0);
  });

  it("moves a name of a district off a spire mark on the map", () => {
    const flat = new FlatCamera();
    flat.resize(1200, 700);
    flat.setBounds({ minX: 0, minZ: 0, maxX: 220, maxZ: 110 });
    const [cx, cz] = [city.lot[o]! + city.lot[o + 2]! / 2, city.lot[o + 1]! + city.lot[o + 3]! / 2];
    flat.pose = { x: cx, z: cz, scale: 8 };
    const lens = flat.labelView();
    const view: LabelView = { viewProjection: lens.viewProjection, eye: lens.eye, pixelsPerMetre: lens.pixelsPerMetre, width: 1200, height: 700 };
    // A district name whose anchor stands just below the spire: above its anchor it would lie on the mark.
    const name: LabelCandidate = { node: 1, kind: LabelKind.District, text: "District", anchor: [cx, 0, cz + 1.5], extent: 400 };
    const plain = placeLabels([name], view, measure);
    expect(plain[0]!.drop).toBeUndefined();
    const keep = flatSpireKeepOut(tall, city, 8);
    const moved = placeLabels([name], { ...view, spires: keep }, measure);
    expect(moved).toHaveLength(1);
    // Off the mark: below or, where that is covered too, to the side.
    expect((moved[0]!.drop ?? 0) !== 0 || (moved[0]!.shift ?? 0) !== 0).toBe(true);
    expect(Math.abs(moved[0]!.x - 600)).toBeGreaterThan(moved[0]!.width / 2);
  });
});

describe("names over roofs hidden behind a taller building", () => {
  // The northern row of district 0 seen from the south, over the rows in front (25 m and 40 m in the grid city).
  const { city, buildings } = gridCity();
  const hidden = buildings[0]![1]!;
  city.height[hidden] = 1.5;
  const index = buildCityIndex(city);
  const o = hidden * 4;
  const anchor: Vec3 = [city.lot[o]! + 3, 1.5 + 0.8, city.lot[o + 1]! + 3];
  const eye: Vec3 = [anchor[0], 60, 150];

  it("lifts the name just over the building in front, and no more than needed", () => {
    expect(topVisible(index, eye, hidden)).toBe(false);
    const lifted = liftedAnchor(index, eye, hidden, anchor)!;
    expect(lifted).not.toBeNull();
    expect(lifted[1]).toBeGreaterThan(anchor[1]);
    expect(lifted[1] - anchor[1]).toBeLessThanOrEqual(HIDDEN_LIFT_MAX);
    const [x, y, z] = lifted;
    const d = Math.hypot(x - eye[0], y - eye[1], z - eye[2]);
    const hit = pickRay(index, { ox: eye[0], oy: eye[1], oz: eye[2], dx: (x - eye[0]) / d, dy: (y - eye[1]) / d, dz: (z - eye[2]) / d });
    expect(!hit || hit.surface === "ground" || hit.node === hidden || hit.t > d - 0.5).toBe(true);
    // A visible roof keeps its anchor; from straight above nothing hides.
    expect(liftedAnchor(index, [anchor[0], 400, anchor[2] + 1], hidden, anchor)).toBeNull();
    // An eye low between the houses: lifting would float the name away; it stays.
    expect(liftedAnchor(index, [anchor[0], 2, 60], hidden, anchor)).toBeNull();
  });

  it("puts the lifted name first, its roof label after it as a fallback, and draws a stem", () => {
    const states = new Uint8Array(city.nodeCount);
    const selected = selectedCandidates(index, [hidden]);
    const lifted = liftHiddenLabels(index, selected, eye, { states });
    expect(lifted).toHaveLength(2);
    expect(lifted[0]!.foot).toEqual(selected[0]!.anchor);
    expect(lifted[1]!.fallback).toBe(true);
    const view = labelView(eye, [anchor[0], 0, anchor[2]]);
    const placed = placeLabels(lifted, view, measure);
    expect(placed).toHaveLength(1);
    expect(placed[0]!.candidate).toBe(0);
    expect(placed[0]!.stem).toBeGreaterThan(0);
    // Without room for the lifted name, the fallback stands (the name is never lost to the lift).
    const block: LabelCandidate = { node: 1, kind: LabelKind.City, text: "X".repeat(80), anchor: lifted[0]!.anchor, extent: 1e4 };
    const crowded = placeLabels([block, ...lifted], { ...view, width: 1280 }, measure);
    expect(crowded.some((p) => p.candidate === 2 || p.candidate === 1)).toBe(true);
    // Signs and names of areas are not lifted.
    const sign: LabelCandidate = { ...selected[0]!, kind: LabelKind.Sign };
    expect(liftHiddenLabels(index, [sign], eye)).toEqual([sign]);
  });
});

describe("the selection flight shows a low building beside a tower", () => {
  const VIEW: FrameView = { fovY: 45, aspect: 16 / 9, azimuth: 0 };
  const { city, buildings } = gridCity();
  // A flat generated type in the northern row, a tower right south of it.
  const flat = buildings[0]![1]!;
  city.height[flat] = 1.5;
  city.height[buildings[0]![4]!] = 45;
  city.height[buildings[0]![7]!] = 45;
  city.flags[flat] = Flag.Generated;
  const index = buildCityIndex(city);

  it("looks down steeper than the usual steepest tilt, keeping the compass direction", () => {
    const pose = framePose(index, [flat], "building", VIEW);
    expect(pose.polar).toBeLessThanOrEqual(STEEP_POLARS[0]);
    expect(pose.azimuth).toBeCloseTo(VIEW.azimuth, 9);
    const box = boxOfNodes(index, [flat]);
    const aim: Vec3 = [(box.minX + box.maxX) / 2, box.height * 0.6, (box.minZ + box.maxZ) / 2];
    const [x, y, z] = aim;
    const e = pose.position;
    const d = Math.hypot(x - e[0], y - e[1], z - e[2]);
    const hit = pickRay(index, { ox: e[0], oy: e[1], oz: e[2], dx: (x - e[0]) / d, dy: (y - e[1]) / d, dz: (z - e[2]) / d });
    expect(!hit || hit.node === flat || hit.t >= d - 0.5).toBe(true);
  });
});

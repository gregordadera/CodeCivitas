/**
 * Findings of a review of the view: the search, a name that stood twice, the
 * tour and the build mode, the tour bar when the agent shows something, "used by" in the card.
 */

import { describe, expect, it } from "vitest";
import { buildCity, NodeKind } from "@codecivitas/core";
import { makeModel } from "../../core/test/model-builder.js";
import { withLocale } from "../src/i18n/i18n.js";
import { SearchIndex } from "../src/ui/search.js";
import { buildCityIndex } from "../src/render/city-index.js";
import { labelCandidates, LabelKind, placeLabels, type LabelView } from "../src/render/labels-layout.js";
import { pixelsPerMetre } from "../src/render/lod.js";
import type { Vec3 } from "../src/render/math.js";
import { tourStarts } from "../src/app/build-mode.js";
import { stateLine } from "../src/ui/tour-text.js";
import { usedByText } from "../src/app/window-text.js";
import { camera } from "./helpers.js";

const lab = buildCity(
  makeModel(
    [{ name: "Lab.Analysis" }, { name: "Lab.Contracts" }, { name: "Lab.Tests", isTest: true }],
    [
      { project: "Lab.Analysis", ns: "Lab.Analysis.Roslyn", name: "CodeAnalyzer" },
      { project: "Lab.Analysis", ns: "Lab.Analysis.Roslyn", name: "AnalyzerIdentityProvider" },
      { project: "Lab.Contracts", ns: "Lab.Contracts", name: "ICodeAnalyzer" },
      { project: "Lab.Contracts", ns: "Lab.Contracts", name: "InvoiceService" },
      { project: "Lab.Contracts", ns: "Lab.Contracts", name: "Invoices" },
      { project: "Lab.Tests", ns: "Lab.Tests.Cli", name: "AnalyzeReuseProfileNoteTests" },
      { project: "Lab.Tests", ns: "Lab.Tests.Application", name: "AnalyzerThen" },
    ],
  ),
).city;

describe("search", () => {
  const search = new SearchIndex(lab);
  const names = (q: string) => search.query(q).map((h) => h.label);

  it("does not count a prefix that takes only the first letter of the next word", () => {
    const hits = search.query("Analyzer");
    const reuse = hits.find((h) => h.label === "AnalyzeReuseProfileNoteTests");
    expect(reuse?.score).toBe(4);
    expect(names("analyzer").indexOf("AnalyzeReuseProfileNoteTests")).toBeGreaterThan(names("analyzer").indexOf("ICodeAnalyzer"));
    // A query typed in camel case means its own words: "InvoiceS" is InvoiceService, "invoices" first the Invoices.
    expect(search.query("InvoiceS").find((h) => h.label === "InvoiceService")?.score).toBe(1);
    expect(names("invoices")[0]).toBe("Invoices");
    expect(search.query("invoices").find((h) => h.label === "InvoiceService")?.score).toBe(4);
    // A whole second word is meant: "invoiceservice" stays a prefix.
    expect(search.query("invoiceservice")[0]).toMatchObject({ label: "InvoiceService", score: 0 });
  });

  it("puts production before tests for prefix, initials and word matches, an exact test name first", () => {
    expect(names("Analyzer").slice(0, 3)).toEqual(["AnalyzerIdentityProvider", "CodeAnalyzer", "ICodeAnalyzer"]);
    expect(names("Analyzer").indexOf("AnalyzerThen")).toBe(3);
    expect(names("AnalyzerThen")[0]).toBe("AnalyzerThen");
  });

  it("finds a project and its root namespace of the same name once", () => {
    const hits = search.query("lab.contracts");
    expect(hits.filter((h) => h.label === "Lab.Contracts").map((h) => h.kind)).toEqual([NodeKind.City]);
    // What lies in the root namespace is still found below the project.
    expect(names("contracts invoice")).toContain("InvoiceService");
  });
});

describe("a name that stood twice", () => {
  it("leaves out the label of a district named like its city while the city's stands", () => {
    const index = buildCityIndex(lab);
    const candidates = labelCandidates(index);
    const city = candidates.find((c) => c.kind === LabelKind.City && c.text === "Lab.Contracts")!;
    const district = candidates.find((c) => c.kind === LabelKind.District && c.text === "Lab.Contracts")!;
    expect(district.sameAs).toBe(city.node);
    expect(candidates.find((c) => c.kind === LabelKind.District && c.text === "Roslyn")?.sameAs).toBeUndefined();
    const o = lab.lot.subarray(city.node * 4, city.node * 4 + 4);
    // Looking at the height of the names, from 140 m.
    const target: Vec3 = [o[0]! + o[2]! / 2, city.anchor[1], o[1]! + o[3]! / 2];
    const eye: Vec3 = [target[0], target[1] + 100, target[2] + 100];
    const cam = camera(eye, target, 45, 1280 / 720);
    const view: LabelView = { viewProjection: cam.viewProjection, eye, width: 1280, height: 720, pixelsPerMetre: pixelsPerMetre(720, cam.fovY) };
    const measure = (text: string) => text.length * 0.55;
    // Large enough on screen to carry their names.
    const pair = [{ ...city, extent: 200 }, { ...district, extent: 150 }];
    const both = placeLabels(pair, view, measure);
    expect(both.map((p) => pair[p.candidate]!.kind)).toEqual([LabelKind.City]);
    // Without the city's label (off screen, too small) the district names itself.
    const alone = placeLabels([pair[1]!], view, measure);
    expect(alone).toHaveLength(1);
  });
});

describe("tour and build mode", () => {
  it("tells a tour that starts or plays on from one that went on playing", () => {
    expect(tourStarts(null, { id: 1, state: "playing" })).toBe(true);
    expect(tourStarts({ id: 1, state: "playing" }, { id: 1, state: "playing" })).toBe(false);
    expect(tourStarts({ id: 1, state: "playing" }, { id: 1, state: "waiting" })).toBe(false);
    expect(tourStarts({ id: 1, state: "paused" }, { id: 1, state: "playing" })).toBe(true);
    expect(tourStarts({ id: 1, state: "ended" }, { id: 2, state: "playing" })).toBe(true);
    expect(tourStarts({ id: 1, state: "playing" }, { id: 1, state: "paused" })).toBe(false);
    expect(tourStarts({ id: 1, state: "playing" }, null)).toBe(false);
  });
});

describe("the tour bar when the agent shows something (TourInfo.agentAction)", () => {
  const tour = (over: object) => ({ state: "paused" as const, pausedBy: "agent" as const, index: 0, total: 2, stations: [], ...over });
  it("says that the agent shows something, or that it paused the tour", () => {
    expect(stateLine(tour({ agentAction: "show" }), "claude")).toBe("Paused: Claude is showing you something.");
    expect(stateLine(tour({ agentAction: "show" }), null)).toBe("Paused: your agent is showing you something.");
    expect(stateLine(tour({ agentAction: "pause" }), "claude")).toBe("Paused by Claude.");
    expect(stateLine(tour({}), "claude")).toBe("Paused by Claude.");
    withLocale("de", () => {
      expect(stateLine(tour({ agentAction: "show" }), "codex")).toBe("Angehalten: Codex zeigt dir etwas.");
      expect(stateLine(tour({ agentAction: "show" }), null)).toBe("Angehalten: Dein Agent zeigt dir etwas.");
    });
  });
});

describe("used by in the card", () => {
  it("counts the distinct types that use it, the tests apart, when the server says so", () => {
    expect(usedByText({ incoming: 1066, outgoing: 14, dependents: { types: 262, tests: 18 } })).toEqual({
      text: "used by 262 types (+18 types in tests) · 14 relations out",
      title: expect.stringContaining("Relations of the model: 1,066 in, 14 out"),
    });
    expect(usedByText({ incoming: 3, outgoing: 1, dependents: { types: 1, tests: 0 } }).text).toBe("used by 1 type · 1 relation out");
    // An older server: the relations, as before.
    expect(usedByText({ incoming: 646, outgoing: 12 }).text).toBe("relations: 646 in · 12 out");
    withLocale("de", () => expect(usedByText({ incoming: 1066, outgoing: 14, dependents: { types: 262, tests: 18 } }).text).toBe("benutzt von 262 Typen (+18 Typen in Tests) · 14 Beziehungen hinaus"));
  });
});

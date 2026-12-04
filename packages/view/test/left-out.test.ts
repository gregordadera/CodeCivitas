import { describe, expect, it } from "vitest";
import type { ModelStatus } from "@codecivitas/core";
import { exportPartsSection } from "../src/app/facts-panel.js";
import type { CodeFactsSource } from "../src/app/code-facts.js";
import { setLocale } from "../src/i18n/i18n.js";

/** What the size left out of the analysis, and the switch that brings it anyway. */
describe("the relations between members left out of a large analysis", () => {
  const source = (parts: { testedBy: boolean; diagnostics: boolean; memberEdges?: boolean }) =>
    ({ exportParts: parts, partAsked: () => null, facts: null }) as unknown as CodeFactsSource;
  const ready = { state: "ready", solution: "S.sln", way: "provider" } as unknown as ModelStatus;

  it("says what was left out and why, and offers the switch while the server sends the choice", () => {
    setLocale("en");
    const status = { ...ready, leftOut: { parts: ["memberEdges"], bytes: 650_000_000, limitBytes: 512_000_000 } } as ModelStatus;
    const s = exportPartsSection(status, source({ testedBy: false, diagnostics: false, memberEdges: false }))!;
    expect(s.switches.map((x) => x.part)).toEqual(["testedBy", "diagnostics", "memberEdges"]);
    const sw = s.switches.find((x) => x.part === "memberEdges")!;
    expect(sw.label).toBe("Relations between members, also when large");
    expect(sw.on).toBe(false);
    expect(sw.inModel).toBeNull();
    expect(s.note).toContain("Left out of this analysis because of its size: the relations between members (with them about 650 MB, more than 512 MB).");
    setLocale("de");
    expect(exportPartsSection(status, source({ testedBy: false, diagnostics: false, memberEdges: false }))!.note).toContain("mit ihnen etwa 650 MB, mehr als 512 MB");
    setLocale("en");
  });

  it("locks the switches of a city that comes from a model file alone, and says why", () => {
    // The sample city, or a .model.json opened by itself: the server names no way an analysis comes (`way` absent).
    setLocale("en");
    const fileOnly = { state: "ready", solution: "Sample.slnx" } as unknown as ModelStatus;
    const s = exportPartsSection(fileOnly, source({ testedBy: false, diagnostics: false }))!;
    expect(s.switches.map((x) => x.disabled)).toEqual([true, true]);
    expect(s.note).toBe("This city comes from a finished model file (like the sample city): nothing analyses it again, so the parts cannot be turned on here.");
    expect(s.switches[0]!.title).toContain("nothing analyses it again");
    // With a way (CodeCivitas' own AICB, or the agent's) they work as before.
    for (const way of ["provider", "agent"] as const) {
      const live = exportPartsSection({ ...fileOnly, way } as ModelStatus, source({ testedBy: false, diagnostics: false }))!;
      expect(live.switches.map((x) => x.disabled)).toEqual([false, false]);
      expect(live.note).not.toContain("model file");
    }
    setLocale("de");
    expect(exportPartsSection(fileOnly, source({ testedBy: false, diagnostics: false }))!.note).toContain("Niemand analysiert sie neu");
    setLocale("en");
  });

  it("shows two switches and no such note for an analysis of ordinary size", () => {
    setLocale("en");
    const s = exportPartsSection(ready, source({ testedBy: false, diagnostics: false }))!;
    expect(s.switches.map((x) => x.part)).toEqual(["testedBy", "diagnostics"]);
    expect(s.note).not.toContain("Left out");
  });
});

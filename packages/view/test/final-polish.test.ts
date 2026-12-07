/**
 * Final check before 0.1: small things for the keyboard and for screen readers, and one sentence that named a button
 * the card does not show. The window's handlers need a browser, so (as `ux-polish.test.ts` does) the checks read the
 * page and the sources: each pattern is what was missing.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { w } from "../src/app/window-text.js";
import { setLocale } from "../src/i18n/i18n.js";
import { readWindowSource } from "./window-source.js";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const page = read("../window/index.html");
const windowSource = readWindowSource();

describe("the agent panel names the button the card shows", () => {
  it("says Note… (Keep… only where a building looks unused), in both languages", () => {
    setLocale("en");
    expect(w("noOrders", { agent: "your agent" })).toContain(`${w("noteAction")} in its card (${w("keepAction")} where it looks unused)`);
    setLocale("de");
    expect(w("noOrders", { agent: "dein Agent" })).toContain(`„${w("noteAction")}“ in seiner Karte („${w("keepAction")}“, wo es ungenutzt aussieht)`);
    setLocale("en");
  });
});

describe("keys in a focused select are the select's", () => {
  it("keeps the window's shortcuts, the tour keys and driving out of it; Escape stays the window's", () => {
    expect(windowSource).toContain('const choosing = (e: KeyboardEvent) => e.target instanceof HTMLSelectElement && e.key !== "Escape";');
    // The three key handlers of the window: tour keys, shortcuts, driving.
    expect(windowSource.match(/typing\(e\.target\) \|\| choosing\(e\)/g)).toHaveLength(3);
    expect(windowSource.match(/typing\(e\.target\)/g)).toHaveLength(3);
  });
});

describe("the search keeps the focus while it is open", () => {
  const source = read("../src/ui/search-box.ts");

  it("holds Tab in its field, the one stop it has", () => {
    expect(source).toMatch(/else if \(e\.key === "Tab"\) void 0;\s+else return;\s+e\.preventDefault\(\);/);
  });

  it("names no active hit once the list is drawn anew", () => {
    expect(source).toMatch(/this\.active = -1;\s+this\.input\.removeAttribute\("aria-activedescendant"\);/);
  });
});

describe("a menu and the bookmark form leave the focus where the user is", () => {
  it("returns the focus to the button that opened the menu before the pick", () => {
    const source = read("../src/ui/dom.ts");
    expect(source).toMatch(/close\(\);\s+(?:\/\/[^\n]*\n\s+)*if \(anchor\.isConnected\) anchor\.focus\(\);\s+item\.onPick\(\);/);
    expect(source).toContain('"aria-current": "true"');
  });

  it("closes the bookmark form with Escape from every field and button, and only that", () => {
    expect(windowSource).toMatch(/bookmarkForm\.addEventListener\("keydown", \(e\) => \{\s+if \(e\.key !== "Escape"\) return;\s+e\.preventDefault\(\);\s+(?:\/\/[^\n]*\n\s+)*e\.stopPropagation\(\);\s+closeBookmarkForm\(\);/);
  });
});

describe("what a screen reader hears", () => {
  it("is not the seconds of a running analysis, every second", () => {
    expect(page).toContain('<div id="caption-hint" class="muted" aria-live="off"></div>');
  });

  it("names the separators of the path bar by what they open, not by their glyph", () => {
    expect(windowSource).toContain('"aria-label": w("placesBetween")');
    expect(windowSource).toContain('"aria-label": w("otherParts", { name: labelOf(c, parent) })');
    expect(windowSource).toContain('"aria-label": w("partsOf", { name: labelOf(c, last) })');
  });
});

describe("reduced motion", () => {
  it("stops the pulse of the build bar as it stops the one of the data dot", () => {
    // The rule follows the setting Motion of the window (a class on the root), no longer the system alone.
    expect(page).toMatch(/:where\(:root\.reduced-motion\) #data \.dot,\s+:where\(:root\.reduced-motion\) #build-bar \.busy::before \{\s+animation: none !important;/);
  });

  it("jumps to a line of the code without the smooth scroll", () => {
    expect(read("../src/ui/code-panel.ts")).toMatch(/const calm = reducedMotion\(\);\n[^\n]*behavior: calm \? "auto" : "smooth"/);
  });
});

describe("German of the lens Path (found by the last proofreading)", () => {
  it("names a station after \"von\" in the dative, and as an object otherwise", async () => {
    const { stepOnto } = await import("../src/i18n/core/lens-path.js");
    const step = (kind: string) => ({ kind, locations: 0 }) as never;
    setLocale("de");
    expect(stepOnto(step("inherit"), "Base")).toBe("Base erbt von ihm");
    expect(stepOnto(step("dispatch"), "IRepo")).toBe("IRepo wird von ihm implementiert");
    expect(stepOnto(step("event"), "Bus")).toBe("Bus behandelt oder löst ein Ereignis von ihm aus");
    expect(stepOnto(step("call"), "A")).toBe("A ruft ihn auf");
    expect(stepOnto(step("use"), "A")).toBe("A benutzt ihn");
    expect(stepOnto(step("inject"), "A")).toBe("A bekommt ihn injiziert");
    setLocale("en");
  });

  it("puts the kind of a start into the dative after \"vom\" and \"von der\"", async () => {
    const { fromKindDe, startKindWord, startKindWordAfterVon } = await import("../src/i18n/core/lens-path.js");
    setLocale("de");
    expect(fromKindDe("markup", "X")).toBe("vom im Markup genannten Typ X");
    expect(fromKindDe("declared", "X")).toBe("von der deklarierten Wurzel X");
    expect(fromKindDe("request", "X")).toBe("vom Anfragetor X");
    expect(fromKindDe("page", "X")).toBe("von der Ansicht X");
    // The nominative stays what it was ("er ist selbst ein im Markup genannter Typ").
    expect(startKindWord("markup")).toBe("im Markup genannter Typ");
    setLocale("en");
    expect(startKindWordAfterVon("markup")).toBe(startKindWord("markup"));
  });

  it("says \"in 3 Schritten\" for the way back", () => {
    expect(read("../src/i18n/core/lens-path.ts")).toContain('in ${countOf(r.back.hops, "Schritt", "Schritten")}');
    expect(read("../src/app/path.ts")).toContain('de: "kein Weg · zurück: {hops}"');
  });
});

describe("texts of the window (found by the last proofreading)", () => {
  it("copies an Anfrage, not a Bitte, and names the member in the dative after \"von\"", () => {
    setLocale("de");
    expect(w("copyRequest")).toBe("Anfrage kopieren");
    expect(w("requestCopied")).toBe("Anfrage kopiert.");
    expect(w("theMember")).toBe("dem Member");
    setLocale("en");
  });

  it("promises nothing as coming that is there", () => {
    const source = read("../src/ui/build-panel.ts");
    expect(source).not.toMatch(/\(coming\)|\(kommt noch\)/);
    expect(source).toContain('en: "More free lots: drag the building in the city."');
  });
});

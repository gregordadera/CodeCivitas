import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OWN_HOME_SCOPE, ownsHomeKeys } from "../src/app/key-scope.js";
import { readWindowSource } from "./window-source.js";

/** An element inside the places named (as they stand in a selector list). */
const inside = (...places: string[]) => ({
  closest: (selector: string) => (selector.split(", ").some((s) => places.includes(s)) ? {} : null),
});

describe("Home and Backspace", () => {
  it("stay with the code, a panel, the card, lists, menus and dialogs", () => {
    for (const place of ["#code", "#panel", "#card", ".menu", "[role='dialog']", "[role='tree']", "[role='listbox']", "[role='grid']", "ul", "table"]) {
      expect(OWN_HOME_SCOPE.split(", ")).toContain(place);
      expect(ownsHomeKeys(inside(place))).toBe(true);
    }
  });

  it("go to the city from the city, the page and the bars around it", () => {
    expect(ownsHomeKeys(inside())).toBe(false); // the canvas, a button of the location bar
    expect(ownsHomeKeys(null)).toBe(false);
    expect(ownsHomeKeys({})).toBe(false); // the document, the window
  });

  it("are asked in the window before it acts, and the guide does not count a Home that stayed in a list", () => {
    const windowTs = readWindowSource();
    const check = windowTs.indexOf('(key === "Backspace" || key === "Home") && ownsHomeKeys(e.target)) return;');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(windowTs.indexOf('else if (key === "Home") app.frameLand();'));
    expect(check).toBeLessThan(windowTs.indexOf('else if (key === "Backspace") back();'));
    const guide = readFileSync(new URL("../src/ui/guide-card.ts", import.meta.url), "utf8");
    expect(guide).toContain('e.key === "Home" && !ownsHomeKeys(e.target)');
  });
});

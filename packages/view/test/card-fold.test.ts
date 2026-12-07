/**
 * The selection card folds to its title and its buttons while the code lies below a low city:
 * at 375 x 812 with the code open the city kept 321 px and the card took
 * 161 of them.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CARD_FOLD_CITY_BELOW, CardFold, cardFolds, type CardFoldRoom } from "../src/ui/card-fold.js";
import { zones } from "../src/ui/cockpit.js";
import { readWindowSource } from "./window-source.js";

const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
const windowSource = readWindowSource();

/** The room of the card in a window this size, with or without the code (as the window lays it out). */
function room(width: number, height: number, code: boolean, panel = false): CardFoldRoom {
  const z = zones({ width, height, code, panel });
  return { layout: z.layout, codeBelow: z.codeBelow, cityHeight: z.city.height };
}

describe("where the card folds", () => {
  it("folds on a phone with the code open, and not without it", () => {
    expect(room(375, 812, true).cityHeight).toBe(321);
    expect(cardFolds(room(375, 812, true))).toBe(true);
    expect(cardFolds(room(375, 812, false))).toBe(false);
  });

  it("folds in any narrow window with the code open, however tall", () => {
    expect(cardFolds(room(430, 1400, true))).toBe(true);
  });

  it("folds in a low medium window with the code below the city (a phone held across)", () => {
    const across = room(800, 494, true);
    expect(across.layout).toBe("medium");
    expect(across.codeBelow).toBe(true);
    expect(across.cityHeight).toBeLessThan(CARD_FOLD_CITY_BELOW);
    expect(cardFolds(across)).toBe(true);
  });

  it("stays whole beside a code column and in a tall enough window with the code below", () => {
    expect(cardFolds(room(1280, 800, true))).toBe(false);
    // The panel open: the code lies below a city of 363 px, beside the card there is room enough.
    const below = room(1280, 800, true, true);
    expect(below.codeBelow).toBe(true);
    expect(cardFolds(below)).toBe(false);
  });
});

describe("folding and unfolding", () => {
  const phone = room(375, 812, true);
  const free = room(375, 812, false);

  it("starts folded, unfolds for the selection shown, folds again on request", () => {
    const fold = new CardFold();
    expect(fold.state(phone, "A")).toBe("folded");
    expect(fold.toggle(phone, "A")).toBe("open");
    expect(fold.state(phone, "A")).toBe("open");
    expect(fold.toggle(phone, "A")).toBe("folded");
  });

  it("folds the card of another selection again", () => {
    const fold = new CardFold();
    fold.toggle(phone, "A");
    expect(fold.state(phone, "B")).toBe("folded");
  });

  it("is whole when the code closes, and folded again when it opens again", () => {
    const fold = new CardFold();
    fold.toggle(phone, "A");
    expect(fold.state(free, "A")).toBe("full");
    expect(fold.state(phone, "A")).toBe("folded");
  });

  it("does nothing where no card folds, and before the window is laid out", () => {
    const fold = new CardFold();
    expect(fold.toggle(free, "A")).toBe("full");
    expect(fold.state(null, "A")).toBe("full");
  });
});

describe("the folded card in the page", () => {
  it("hides all but the title, the buttons and an open form", () => {
    expect(css).toMatch(/#card\.folded > :not\(h2\):not\(\.card-actions\):not\(\.noteform\) \{\s*display: none;/);
  });

  it("makes the title a button that says whether the card is open (aria-expanded) and names the card it controls", () => {
    expect(windowSource).toContain('fold.setAttribute("aria-expanded", String(state !== "folded"))');
    expect(windowSource).toMatch(/cls: "card-fold", attrs: \{ "aria-controls": "card" \}/);
    // Both titles of the card go through it: one selection and several.
    expect(windowSource.match(/card\.append\(cardTitle\(/g)?.length).toBe(2);
    expect(windowSource).not.toMatch(/card\.append\(h\(doc, "h2"/);
  });
});

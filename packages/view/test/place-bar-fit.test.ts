/**
 * The location bar gives way in a fixed order:
 * the status line, then the question in the lens chip, then the parts of the path before the current place, and only
 * then the name of the current place. At 1280 px with a selection the name used to end in "…" while the chip kept its
 * question (270 px).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fitPlaceBar,
  PLACE_BAR_STEPS,
  placeBarFits,
  type PlaceBarMeasure,
  type PlaceBarStep,
} from "../src/ui/place-bar-fit.js";

const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";

/** The declarations of every rule with exactly this selector (the last one wins, as in the browser). */
function rule(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*${escaped}\\s*\\{([^}]*)\\}`, "g");
  let found = false;
  for (const match of css.matchAll(pattern)) {
    found = true;
    for (const line of match[1]!.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
      const at = line.indexOf(":");
      if (at > 0) out.set(line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/\s+/g, " "));
    }
  }
  if (!found) throw new Error(`no rule for ${selector}`);
  return out;
}

/**
 * A bar in numbers: the parts of the path at their natural and least widths, the current name, the question and
 * what else the bar holds. Each step frees what the page would free.
 */
function bar(room: number, o: { parts: { natural: number; least: number }[]; name: { natural: number; least: number }; question: number; rest: number }) {
  const taken = new Set<PlaceBarStep>();
  const measure = (): PlaceBarMeasure => {
    const parts = o.parts.reduce((s, p) => s + (taken.has("parts") ? p.least : p.natural), 0);
    const name = taken.has("name") ? o.name.least : o.name.natural;
    const question = taken.has("question") ? 0 : o.question;
    const pathRoom = Math.max(0, room - o.rest - question);
    // The parts that may shrink take what they can; the path never needs more than its parts at their widths.
    const need = parts + name;
    return { path: { scrollWidth: need, clientWidth: Math.min(need, pathRoom) }, bar: { scrollWidth: room, clientWidth: room } };
  };
  const steps = fitPlaceBar(measure, (s) => taken.add(s));
  return { steps, fits: placeBarFits(measure()) };
}

const path = { parts: [{ natural: 50, least: 39 }, { natural: 146, least: 39 }, { natural: 54, least: 39 }], name: { natural: 85, least: 65 } };

describe("the location bar gives way", () => {
  it("takes the steps in this order: the question, the parts before the current place, the name", () => {
    expect(PLACE_BAR_STEPS).toEqual(["question", "parts", "name"]);
  });

  it("keeps the question where everything fits", () => {
    expect(bar(1000, { ...path, question: 200, rest: 400 })).toEqual({ steps: [], fits: true });
  });

  it("leaves out the question before a part of the path is cut", () => {
    // 335 for the path, 200 for the question, 400 for the rest: 935 would be needed.
    expect(bar(900, { ...path, question: 200, rest: 400 })).toEqual({ steps: ["question"], fits: true });
  });

  it("cuts the parts before the current place before its name", () => {
    expect(bar(650, { ...path, question: 200, rest: 400 })).toEqual({ steps: ["question", "parts"], fits: true });
  });

  it("cuts the current name last, with a long name in a narrow bar", () => {
    const long = { natural: 218, least: 65 };
    expect(bar(600, { ...path, name: long, question: 200, rest: 400 }).steps).toEqual(["question", "parts", "name"]);
  });

  it("also lets the question go when the bar itself overflows", () => {
    const taken: PlaceBarStep[] = [];
    let question = 200;
    fitPlaceBar(
      () => ({ path: { scrollWidth: 300, clientWidth: 300 }, bar: { scrollWidth: 1100 + question, clientWidth: 1280 } }),
      (s) => {
        taken.push(s);
        if (s === "question") question = 0;
      },
    );
    expect(taken).toEqual(["question"]);
  });

  it("counts one pixel more as rounding, not as a cut", () => {
    expect(placeBarFits({ path: { scrollWidth: 386, clientWidth: 385 }, bar: { scrollWidth: 1280, clientWidth: 1280 } })).toBe(true);
    expect(placeBarFits({ path: { scrollWidth: 387, clientWidth: 385 }, bar: { scrollWidth: 1280, clientWidth: 1280 } })).toBe(false);
  });
});

describe("the style sheet of the location bar", () => {
  it("lets no part of the path shrink by itself: any shrinking ends a name in an ellipsis", () => {
    expect(rule("#path .seg").get("flex")).toBe("0 0 auto");
    expect(rule("#path .seg.current").get("flex-shrink")).toBeUndefined();
  });

  it("has a rule for each step, the name shrinking last and by a factor of at least 1", () => {
    expect(rule("#lens-chip.no-question .question").get("display")).toBe("none");
    expect(rule("#path.squeeze-parts .seg").get("flex-shrink")).toBe("1");
    expect(rule("#path.squeeze-parts:not(.squeeze) .seg.current").get("flex-shrink")).toBe("0");
    // Below 1, flex shares out only that part of the lack: the rest was cut at the edge of the path without "…".
    expect(Number(rule("#path.squeeze .seg.current").get("flex-shrink"))).toBeGreaterThanOrEqual(1);
    expect(Number(rule("#path.squeeze .seg:not(.current)").get("flex-shrink"))).toBeGreaterThanOrEqual(100);
  });

  it("measures in a medium window too: only a narrow one hides the question always", () => {
    expect(css).not.toMatch(/body\[data-layout="medium"\] #lens-chip \.question/);
    expect(css).toMatch(/body\[data-layout="narrow"\] #lens-chip \.question/);
  });

  it("lets the status line give way long before the path", () => {
    const shrink = Number(rule("#data").get("flex")?.split(" ")[1]);
    expect(shrink).toBeGreaterThanOrEqual(100);
  });

  it("no longer says that the lens question keeps its words", () => {
    expect(css).not.toContain("the lens question keeps its words");
  });
});

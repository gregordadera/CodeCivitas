/**
 * The page never grows wider than a narrow window. At 375 px the bottom bar used to need 388 px
 * (eight buttons of at least 44 px with 4 px between them), so a phone widened the page by 16 px and every dialog sat
 * off centre; the source editor's padding and border came on top of its width. These checks read the style sheet of
 * the window page and do the sums the browser would do.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NARROW_BELOW, areas } from "../src/ui/cockpit.js";

const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";

/** The declarations of the rule with exactly this selector, as a map (the last one wins, as in the browser). */
function rule(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A rule of this page starts on a line of its own.
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*${escaped}\\s*\\{([^}]*)\\}`, "g");
  let found = false;
  for (const match of css.matchAll(pattern)) {
    found = true;
    for (const line of match[1]!.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
      const at = line.indexOf(":");
      if (at > 0) out.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
    }
  }
  if (!found) throw new Error(`no rule for ${selector}`);
  return out;
}

/** A length in px ("12px", "0"); the sides of a padding shorthand as [top, right, bottom, left]. */
const px = (value: string | undefined): number => (value === undefined || value === "0" ? 0 : Number(/^(-?[\d.]+)px$/.exec(value)?.[1] ?? NaN));
function sides(value: string | undefined): [number, number, number, number] {
  const p = (value ?? "0").split(/\s+/).map(px);
  const [t, r = t, b = t, l = r] = p;
  return [t!, r!, b!, l!];
}

describe("a line of the tab Chronicle", () => {
  it("wraps what is under the name to two lines at most instead of cutting it off", () => {
    const sub = rule(".item.chronicle-row .t span");
    expect(sub.get("white-space")).toBe("normal");
    expect(sub.get("-webkit-line-clamp")).toBe("2");
    expect(sub.get("line-clamp")).toBe("2");
    expect(sub.get("display")).toBe("-webkit-box");
  });
});

describe("the bottom bar of a narrow window", () => {
  // The narrow rule over the bar's own: the gap between the buttons, for one, comes from there unless set again.
  const bar = new Map([...rule("#rail"), ...rule('body[data-layout="narrow"] #rail')]);
  const button = rule('body[data-layout="narrow"] #rail button');

  it("holds every area side by side down to 360 px, Upkeep and a named agent included", () => {
    const count = areas("OpenCode", { upkeep: true }).length;
    expect(count).toBe(8);
    const [, right, , left] = sides(bar.get("padding"));
    const need = count * px(button.get("min-width")) + (count - 1) * px(bar.get("gap")) + left + right;
    expect(need).toBeLessThanOrEqual(360);
  });

  it("lets a button shrink to its least width and give the spare room to all", () => {
    // A button as wide as its name may shrink (a long name ends in "…") and grows into what is left.
    expect(button.get("flex")).toBe("1 1 auto");
    expect(button.get("grid-template-columns")).toBe("minmax(0, 1fr)");
    const name = rule('body[data-layout="narrow"] #rail .name');
    expect(name.get("max-width")).toContain("100%");
    const [, right, , left] = sides(button.get("padding"));
    expect(px(name.get("min-width")) + left + right + 2).toBeLessThanOrEqual(px(button.get("min-width")));
  });

  it("scrolls in itself when even that does not fit, never the page", () => {
    expect(bar.get("overflow-x")).toBe("auto");
    // With room to spare at the start a centred row would hide its first button when it overflows.
    expect(bar.get("justify-content")).toBe("flex-start");
    expect(rule('body[data-layout="narrow"] #rail button:focus-visible').get("outline-offset")).toBe("-2px");
  });

  it("is the bar of windows below the narrow stage only", () => {
    expect(NARROW_BELOW).toBeGreaterThan(360);
  });
});

describe("the source editor dialog", () => {
  /** Width of the frame (content, padding, border) in a window this wide, and the room left on either side. */
  function frame(width: number, narrow: boolean): { frame: number; margin: number } {
    const base = rule(".source-editor-dialog");
    const own = narrow ? rule('body[data-layout="narrow"] .source-editor-dialog') : new Map<string, string>();
    const get = (key: string) => own.get(key) ?? base.get(key);
    const vw = (expr: string): number => {
      // calc(100vw - Npx), min(Apx, Bvw)
      const calc = /^calc\(100vw - ([\d.]+)px\)$/.exec(expr);
      if (calc) return width - Number(calc[1]);
      const min = /^min\(([\d.]+)px, ([\d.]+)vw\)$/.exec(expr);
      if (min) return Math.min(Number(min[1]), (Number(min[2]) * width) / 100);
      throw new Error(`unknown width ${expr}`);
    };
    const content = Math.min(vw(get("width")!), vw(get("max-width")!));
    const [, right, , left] = sides(get("padding"));
    const border = px(/^(\S+)/.exec(get("border") ?? "0")?.[1]);
    const total = content + left + right + 2 * border;
    return { frame: total, margin: (width - total) / 2 };
  }

  it("lies wholly in a phone window with its frame visible", () => {
    for (const width of [360, 375, 390]) expect(frame(width, true).margin).toBeGreaterThanOrEqual(6);
  });

  it("keeps its width on a desktop", () => {
    expect(frame(1280, false).frame).toBe(900 + 34);
    // 94 % of an 800 px window, as before.
    expect(frame(800, false).frame).toBeCloseTo(752 + 34, 5);
  });
});

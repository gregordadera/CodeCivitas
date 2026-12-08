/**
 * Small things found on a walk through the window as a new user, and kept right here: text on the accent colour can
 * be read, the path of a file takes the room beside it, the draft of a question stands over the city, the map buttons
 * of a narrow window stand above the selection card, and a tour that the guide ends leaves no bar behind. The checks
 * read the style sheet of the window page as `narrow-width.test.ts` does.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TourInfo, ViewMessage } from "@codecivitas/core";
import { TourPlayback, type SpeechResult, type TourSpeaker } from "../src/app/tour-player.js";
import { NARROW_BELOW } from "../src/ui/cockpit.js";
import { minimapFits, minimapSize } from "../src/ui/minimap.js";
import { readWindowSource } from "./window-source.js";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../window/index.html");
const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";

/** The declarations of every rule with exactly this selector, as a map (the last one wins, as in the browser). */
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

/** Contrast of two colours "#rrggbb" as WCAG counts it. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("text on the accent colour", () => {
  const root = rule(":root");

  it("has a colour of its own that can be read on it", () => {
    const accent = root.get("--accent")!;
    const on = root.get("--accent-on")!;
    expect(accent).toMatch(/^#[0-9a-f]{6}$/);
    expect(on).toMatch(/^#[0-9a-f]{6}$/);
    // Small text: the badge of the bar is 10 px.
    expect(contrast(accent, on)).toBeGreaterThanOrEqual(4.5);
    // White on it was not: under 3 to 1.
    expect(contrast(accent, "#ffffff")).toBeLessThan(3);
  });

  it("is used wherever the accent is a filled background", () => {
    expect(css).not.toMatch(/background: var\(--accent\);\s*color: #fff/);
    for (const selector of ["#rail .badge", "#postcard .actions .primary", "#guide .g-next.ready", "#card .noteform.todoform .primary:not(:disabled)"]) {
      const r = rule(selector);
      expect(r.get("background")).toBe("var(--accent)");
      expect(r.get("color")).toBe("var(--accent-on)");
    }
  });
});

describe("the head of the code panel", () => {
  it("gives the path of the file the free room of its row, up to its full length", () => {
    const path = rule("#code header .row.tools .path");
    const [grow, shrink] = path.get("flex")!.split(" ").map(Number);
    // The gap beside it grows with 1: nearly all free room goes to the path first.
    expect(grow).toBeGreaterThanOrEqual(100);
    expect(shrink).toBe(1);
    expect(path.get("max-width")).toBe("max-content");
    // It still gives way before the tools leave the row.
    expect(path.get("min-width")).toBe("8em");
  });
});

describe("the draft of a question", () => {
  it("stands over the city, so the code beside it stays readable", () => {
    const draft = rule("#question-draft");
    expect(draft.get("inset")).toBe("auto var(--city-r) max(28px, var(--city-b)) var(--city-l)");
    expect(draft.get("margin")).toBe("0 auto");
    // As wide as the city leaves it, but never narrower than a small window allows.
    expect(draft.get("width")).toBe("min(660px, max(calc(var(--city-w) - 24px), min(420px, calc(100vw - 24px))))");
  });
});

describe("the map buttons of a narrow window", () => {
  it("stand above the selection card and stay inside the city", () => {
    const box = rule('body[data-layout="narrow"]:not(.presenting) #mapbox');
    const bottom = box.get("bottom")!;
    expect(bottom).toContain("var(--card-h, 0px)");
    expect(bottom).toContain("var(--tour-h, 0px)");
    expect(bottom.startsWith("min(")).toBe(true);
    expect(bottom).toContain("var(--city-h)");
    // The window tells the style sheet how high the card is.
    expect(readWindowSource()).toContain('style.setProperty("--card-h"');
  });

  it("leave out the button of the mini map where the city has no room for it", () => {
    // A phone, and a small window: the button would look switched on and show nothing.
    expect(minimapFits(375, 686)).toBe(false);
    expect(minimapFits(754, 210)).toBe(false);
    expect(minimapFits(1234, 726)).toBe(true);
    // The upper end of the narrow stage has room: the button belongs to the room, not to the stage.
    expect(minimapFits(NARROW_BELOW - 1, 600)).toBe(true);
    for (const [width, height] of [[375, 686], [599, 2000], [2000, 339], [600, 340], [1234, 726]] as const) {
      const shown = minimapSize({ wanted: true, city: true, mapView: false, width, height, captionOpen: false }) !== null;
      expect(shown).toBe(minimapFits(width, height));
    }
    expect(readWindowSource()).toContain("minimapButton.hidden = !minimapFits(");
  });
});

describe("words", () => {
  it("calls light and dark the same in the settings as on the button and in the search", () => {
    const heading = /appearance: \{ en: "([^"]+)", de: "([^"]+)" \}/.exec(read("../src/app/window-text.ts"))!;
    const command = /command: \{ en: "([^":]+): \{choice\}", de: "([^":]+): \{choice\}" \}/.exec(read("../src/app/appearance.ts"))!;
    expect([heading[1], heading[2]]).toEqual([command[1], command[2]]);
  });
});

describe("a tour that the guide ends", () => {
  const speaker: TourSpeaker = { supported: false, speak: (_text: string, _lang: string, done: (r: SpeechResult) => void) => done("no-voice"), cancel: () => {} };
  const info = (state: TourInfo["state"]): TourInfo => ({ id: 1, title: "Tour", lang: "en", level: "developer", origin: "agent", stations: [{ title: "S", text: "One.", symbols: [], seconds: 6 }], total: 1, index: 0, state });
  const setup = () => {
    const sent: ViewMessage[] = [];
    const p = new TourPlayback({ send: (m) => sent.push(m), clock: { now: () => 0, setTimeout: () => 0, clearTimeout: () => {} }, speaker, changed: () => {} });
    return { p, sent };
  };

  it("leaves no bar behind: stopped and dismissed, it is gone once the server says it ended", () => {
    const { p, sent } = setup();
    p.update(info("playing"));
    expect(p.active).toBe(true);
    // What the guide does when it begins (window/guide.ts).
    p.control("stop");
    p.dismiss();
    expect(sent.some((m) => m.type === "tour.control" && m.action === "stop")).toBe(true);
    p.update(info("ended"));
    expect(p.active).toBe(false);
  });

  it("does the same for a tour that had ended already", () => {
    const { p } = setup();
    p.update(info("playing"));
    p.update(info("ended"));
    expect(p.active).toBe(true);
    p.control("stop");
    p.dismiss();
    expect(p.active).toBe(false);
  });

  it("is what the guide of the window does, and a tour in a narrow window gets the city", () => {
    const source = readWindowSource();
    expect(source).toMatch(/if \(playback\.active\) \{\s+playback\.control\("stop"\);\s+playback\.dismiss\(\);/);
    expect(source).toMatch(/const cityFirst = \(\) => \{\s+if \((?:ctx\.)?layout === "narrow" && cockpit\.panel\) (?:ctx\.)?closePanel\(\);/);
  });
});

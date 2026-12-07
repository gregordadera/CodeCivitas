import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readWindowSource } from "./window-source.js";

const windowTs = readWindowSource();
const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");

describe("the veil over a window another one leads", () => {
  it("says its sentence on a button, which takes the focus and gives it back", () => {
    expect(windowTs).toContain("showVeil(!app.isLeading)");
    expect(windowTs).toContain('const veilButton = h(doc, "button"');
    expect(windowTs).toContain("veilButton.focus({ preventScroll: true })");
    // The sentence is no longer the veil's own text, where only the mouse reached it.
    expect(windowTs).not.toContain('overlay.textContent = w("otherWindow")');
    expect(html).toContain("#overlay button {");
  });
});

describe("the explanation, the toast and the menus", () => {
  it("gives the focus back to what opened the explanation when it goes", () => {
    const live = readFileSync(new URL("../src/ui/live-panel.ts", import.meta.url), "utf8");
    expect(live).toContain("if (!wasShown) this.opener =");
    expect(live).toContain("opener.focus({ preventScroll: true })");
  });

  it("says a toast through a live region that is in the page from the start, not through the toast that comes with it", () => {
    expect(html).toContain('<div id="toast-say" class="sr-only" role="status" aria-live="polite"></div>');
    expect(html).toContain('<div id="toast" class="panel" hidden></div>');
    expect(windowTs).toContain('const sayToast = liveSayer($("toast-say"));');
    expect(windowTs).toContain("sayToast(text);");
  });

  it("keeps a menu inside a narrow window: a long name wraps", () => {
    expect(html).toMatch(/\.menu\[role="menu"\] \{[^}]*width: max-content;[^}]*max-width: calc\(100vw - 8px\);/);
    expect(html).toMatch(/\.menu\[role="menu"\] button \{[^}]*white-space: normal;/);
  });
});

describe("the panel Structure after a change of language", () => {
  const panel = readFileSync(new URL("../src/ui/structure-panel.ts", import.meta.url), "utf8");

  it("sets every word its constructor set once anew, and the window asks it to", () => {
    const constructor = panel.slice(panel.indexOf("  constructor("), panel.indexOf("  /** Feeds the panel"));
    const relabel = panel.slice(panel.indexOf("  relabel(): void {"), panel.indexOf("  /** Puts the focus into the tree"));
    const keys = new Set([...constructor.matchAll(/\bm\("(\w+)"\)/g)].map((x) => x[1]!));
    expect(keys.size).toBeGreaterThanOrEqual(8);
    for (const key of keys) expect(relabel).toContain(`m("${key}")`);
    expect(relabel).toContain("this.field.placeholder");
    expect(relabel).toContain('this.drawnFor = ""');
    expect(windowTs).toContain("structurePanel.relabel();");
  });
});

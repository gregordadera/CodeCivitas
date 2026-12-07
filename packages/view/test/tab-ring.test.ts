import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { followTabKey, TAB_RING_CLASS, type TabRingDocument } from "../src/ui/tab-ring.js";
import { readWindowSource } from "./window-source.js";

/** A document that records its listeners and the classes of its body. */
function fakeDocument() {
  const classes = new Set<string>();
  const listeners = new Map<string, ((e: { key: string }) => void)[]>();
  const doc = {
    addEventListener(type: string, listener: (e: { key: string }) => void, capture: boolean) {
      expect(capture).toBe(true);
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    body: { classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) } },
  } as unknown as TabRingDocument;
  const fire = (type: string, key = "") => listeners.get(type)?.forEach((l) => l({ key }));
  return { doc, classes, fire };
}

describe("the focus ring for the Tab key", () => {
  it("is on from a Tab until a pointer press, and other keys leave it as it is", () => {
    const { doc, classes, fire } = fakeDocument();
    followTabKey(doc);
    expect(classes.has(TAB_RING_CLASS)).toBe(false);
    fire("keydown", "k");
    expect(classes.has(TAB_RING_CLASS)).toBe(false);
    fire("keydown", "Tab");
    expect(classes.has(TAB_RING_CLASS)).toBe(true);
    fire("keydown", "w");
    expect(classes.has(TAB_RING_CLASS)).toBe(true);
    fire("pointerdown");
    expect(classes.has(TAB_RING_CLASS)).toBe(false);
  });

  it("frames the city, the code and the editor only with the class, and the window follows the Tab key", () => {
    const html = readFileSync(new URL("../window/index.html", import.meta.url), "utf8");
    for (const target of [":has(#city:focus)::after", " #code .scroll:focus", " .cm-editor.cm-focused"]) {
      expect(html).toContain(`body.${TAB_RING_CLASS}${target}`);
    }
    const window = readWindowSource();
    expect(window).toContain("followTabKey(doc)");
  });
});
